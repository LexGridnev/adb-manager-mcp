import * as std from "qjs:std";

console.log("=== Testing ADB Manager v2.0 QuickJS MCP Server (mcp/server.js) ===");

let passed = 0;
let failed = 0;

function verify(condition, msg) {
  if (condition) {
    console.log(`✓ PASS: ${msg}`);
    passed++;
  } else {
    console.log(`✗ FAIL: ${msg}`);
    failed++;
  }
}

const home = std.getenv("HOME") || "/data/data/com.termux/files/home";
const repoDir = `${home}/adb-manager-mcp`;
const serverJs = `${repoDir}/mcp/server.js`;

verify(std.loadFile(serverJs) !== null, "mcp/server.js exists");

function sendJsonRpc(requests) {
  const tmpIn = `/data/data/com.termux/files/usr/tmp/adb_mcp_in_${Date.now()}.jsonl`;
  const f = std.open(tmpIn, "w");
  for (const r of requests) {
    f.puts(JSON.stringify(r) + "\n");
  }
  f.close();

  const p = std.popen(`qjs -m "${serverJs}" < "${tmpIn}" 2>/dev/null`, "r");
  const out = p ? p.readAsString() : "";
  if (p) p.close();
  std.popen(`rm -f "${tmpIn}"`, "r").close();

  return out
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);
}

const responses = sendJsonRpc([
  { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
  { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "adb_get_potential_ips", arguments: {} } },
  { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "adb_health_check", arguments: {} } }
]);

verify(responses.length === 4, `Received 4 JSON-RPC responses (got ${responses.length})`);

const initRes = responses.find((r) => r.id === 1);
verify(
  Boolean(initRes && initRes.result && initRes.result.serverInfo && initRes.result.serverInfo.name === "adb-manager-mcp"),
  "initialize returns serverInfo.name = adb-manager-mcp"
);

const listRes = responses.find((r) => r.id === 2);
const tools = listRes?.result?.tools || [];
verify(tools.length >= 23, `tools/list exposes at least 23 ADB tools (got ${tools.length})`);
verify(
  tools.some((t) => t.name === "adb_unlock_phantom_limit"),
  "tools/list includes adb_unlock_phantom_limit (Android 12-15 Phantom Killer disabler)"
);
verify(
  tools.some((t) => t.name === "adb_mdns_discover"),
  "tools/list includes adb_mdns_discover (Wireless Debugging mDNS auto-discovery)"
);

const ipsRes = responses.find((r) => r.id === 3);
const ipsText = ipsRes?.result?.content?.[0]?.text || "";
verify(ipsText.includes("127.0.0.1"), "adb_get_potential_ips returns 127.0.0.1");

const healthRes = responses.find((r) => r.id === 4);
const healthText = healthRes?.result?.content?.[0]?.text || "";
verify(healthText.includes("ADB Binary:"), "adb_health_check reports ADB Binary status");

// Security checks on mcp/server.js and mcp/server.py
const srvCode = std.loadFile(serverJs) || "";
const pyCode = std.loadFile(`${repoDir}/mcp/server.py`) || "";
verify(srvCode.includes("/^[a-zA-Z0-9_.]+$/") && pyCode.includes("os.path.basename"), "adb_app_info & adb_screenshot validate package/filename against command injection & path traversal");

const secResponses = sendJsonRpc([
  { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "adb_app_info", arguments: { package: "com.android.settings;id" } } }
]);
const secRes = secResponses.find((r) => r.id === 10);
const secText = secRes?.result?.content?.[0]?.text || "";
verify(secText.includes("Invalid package name"), "adb_app_info blocks shell injection in package parameter");

// Verify adb_screenshot writes to ${HOME}/${safeBase} and server supports Content-Length framing + ping
const srvLatest = std.loadFile(serverJs) || "";
verify(srvLatest.includes("${HOME}/${safeBase}"), "adb_screenshot saves pulled screenshot inside $HOME");
verify(srvLatest.includes("utf8ByteLength") && srvLatest.includes('method === "ping"'), "adb-mcp supports Content-Length UTF-8 framing and ping");

// Verify option injection protection on adb_connect, adb_push, adb_pull, adb_install
const optResponses = sendJsonRpc([
  { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "adb_connect", arguments: { target: "--help" } } },
  { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "adb_install", arguments: { local_path: "--help" } } }
]);
const optConn = optResponses.find((r) => r.id === 11)?.result?.content?.[0]?.text || "";
const optInst = optResponses.find((r) => r.id === 12)?.result?.content?.[0]?.text || "";
verify(optConn.includes("Error:") && optInst.includes("Error:"), "adb_connect & adb_install block leading-dash option injection");
const pyLatest = std.loadFile(`${repoDir}/mcp/server.py`) || "";
verify(pyLatest.includes("re.match") && pyLatest.includes("int(arguments.get"), "mcp/server.py validates package regex and integer keycode against adb shell injection");

// Round 3 Security: Verify adb_pair_and_connect blocks nested single-quote RCE and server.js uses positional $1 in bash -c
const pairRceResponses = sendJsonRpc([
  { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "adb_pair_and_connect", arguments: { target: "127.0.0.1:4444;echo_RCE_EXECUTED", code: "123456;echo_RCE_EXECUTED" } } }
]);
const pairRceText = pairRceResponses.find((r) => r.id === 13)?.result?.content?.[0]?.text || "";
verify(
  pairRceText.includes("Error:") && !pairRceText.includes("RCE_EXECUTED") && !srvLatest.includes("bash -c 'source ${shQuote"),
  "adb_pair_and_connect prevents nested single-quote RCE and validates target/code"
);
verify(
  !pyLatest.includes("f\"source {BASE_DIR}") && pyLatest.includes("SAFE_LIB"),
  "mcp/server.py quotes BASE_DIR in all bash -c subshells"
);

// Round 4 Security: sensitive path guards on adb_push/adb_pull, exec-out screenshot, and MAX_CONTENT_LENGTH
const tmpSym = `/data/data/com.termux/files/usr/tmp/adb_mcp_sym_${Date.now()}.txt`;
std.popen(`ln -sfn "${home}/.config/zerog/github_token" "${tmpSym}"`, "r").close();
const pathSecResponses = sendJsonRpc([
  { jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "adb_push", arguments: { local_path: "~/.config/zerog/github_token" } } },
  { jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "adb_push", arguments: { local_path: "~/.config/rclone/rclone.conf" } } },
  { jsonrpc: "2.0", id: 16, method: "tools/call", params: { name: "adb_push", arguments: { local_path: tmpSym } } },
  { jsonrpc: "2.0", id: 17, method: "tools/call", params: { name: "adb_pull", arguments: { remote_path: "/sdcard/a.txt", local_path: "~/.bashrc" } } },
  { jsonrpc: "2.0", id: 18, method: "tools/call", params: { name: "adb_pull", arguments: { remote_path: "../etc/passwd", local_path: "." } } },
  { jsonrpc: "2.0", id: 19, method: "tools/call", params: { name: "adb_screenshot", arguments: { filename: ".." } } }
]);
std.popen(`rm -f "${tmpSym}"`, "r").close();
for (const rid of [14, 15, 16, 17, 18, 19]) {
  const txt = pathSecResponses.find((r) => r.id === rid)?.result?.content?.[0]?.text || "";
  verify(txt.includes("Error:") || txt.toLowerCase().includes("blocked"), `adb-mcp blocks unsafe path/filename check id=${rid}`);
}
verify(
  srvLatest.includes("adb exec-out screencap -p") && !srvLatest.includes("/sdcard/${safeBase}"),
  "adb_screenshot streams directly via exec-out without /sdcard/ staging"
);
verify(
  srvLatest.includes("MAX_CONTENT_LENGTH"),
  "adb-mcp enforces MAX_CONTENT_LENGTH cap on Content-Length framing"
);

console.log("------------------------------------------------------------");
console.log(`ADB Manager QuickJS MCP Tests: Passed: ${passed} | Failed: ${failed}`);
console.log("------------------------------------------------------------");

if (failed > 0) std.exit(1);
std.exit(0);
