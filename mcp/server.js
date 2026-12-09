import * as std from "qjs:std";

const HOME = std.getenv("HOME") || "/data/data/com.termux/files/home";
const SCRIPT_PATH = scriptArgs[0] || `${HOME}/adb-manager-mcp/mcp/server.js`;
const BASE_DIR = SCRIPT_PATH.replace(/\/mcp\/server\.js$/, "");
const LIB_PATH = `${BASE_DIR}/lib/adb_core.sh`;

function shQuote(s) {
  return "'" + String(s ?? "").replace(/'/g, "'\\''") + "'";
}

function runShell(cmd) {
  const pipe = std.popen(cmd + " </dev/null 2>&1", "r");
  if (!pipe) return "";
  const out = pipe.readAsString();
  pipe.close();
  return out ? out.trim() : "";
}

function isSensitivePath(rawPath) {
  const raw = String(rawPath || "").trim();
  if (!raw || raw.includes("..") || /[\x00-\x1f]/.test(raw)) return true;
  const checkStr = (p) => {
    let norm = String(p || "").replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
    if (norm.startsWith("~/")) norm = `${HOME.toLowerCase()}/${norm.slice(2)}`;
    if (!norm.startsWith("/")) norm = "/" + norm;
    if (/\/(\.git|\.config|\.gemini|\.ssh|\.gnupg|\.termux|\.claude|\.codespeak)(\/|$)/.test(norm)) {
      return true;
    }
    const base = norm.split("/").pop() || "";
    return (
      base === ".env" ||
      base.startsWith(".env.") ||
      base === "mcp_config.json" ||
      base === "auth.json" ||
      base === "nlm_auth.json" ||
      base === "rclone.conf" ||
      base === ".netrc" ||
      base === ".git-credentials" ||
      base === ".bashrc" ||
      base === ".profile" ||
      base === ".bash_profile" ||
      base === ".bash_history" ||
      base === "settings.json" ||
      base.includes("token") ||
      base.includes("secret") ||
      base.includes("api_key") ||
      base.startsWith("id_rsa") ||
      base.startsWith("id_ed25519") ||
      base.endsWith(".key") ||
      base.endsWith(".pem") ||
      base === "history.jsonl" ||
      base.startsWith("transcript") ||
      base.endsWith(".db") ||
      /\.db-(wal|shm|journal)$/.test(base) ||
      /\.sqlite3?$/.test(base)
    );
  };
  if (checkStr(raw)) return true;
  const expanded = raw.startsWith("~/") ? `${HOME}/${raw.slice(2)}` : raw;
  const canon = runShell(`realpath -m -- ${shQuote(expanded)} 2>/dev/null || true`);
  return Boolean(canon && checkStr(canon));
}

function expandHomePath(rawPath) {
  const s = String(rawPath || "").trim();
  if (s === "~") return HOME;
  if (s.startsWith("~/")) return `${HOME}/${s.slice(2)}`;
  return s;
}

function textResult(text) {
  return [{ type: "text", text: String(text || "") }];
}

const TOOLS = [
  {
    name: "adb_connect",
    description: "Connect to a device via ADB Wireless Debugging",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "IP:Port (default: localhost:5555)" }
      }
    }
  },
  {
    name: "adb_devices",
    description: "List connected ADB devices",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_shell",
    description: "Run a shell command on the connected Android device",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell command to run" }
      },
      required: ["command"]
    }
  },
  {
    name: "adb_list_packages",
    description: "List all installed packages on the device",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_list_apps",
    description: "List installed apps with filtering (all, user, system, enabled, disabled)",
    inputSchema: {
      type: "object",
      properties: {
        filter: {
          type: "string",
          enum: ["all", "user", "system", "enabled", "disabled"],
          description: "Filter type (default: all)"
        }
      }
    }
  },
  {
    name: "adb_app_info",
    description: "Get detailed info about a specific package",
    inputSchema: {
      type: "object",
      properties: {
        package: { type: "string", description: "Package name (e.g., com.android.chrome)" }
      },
      required: ["package"]
    }
  },
  {
    name: "adb_device_info",
    description: "Get detailed device information (Model, OS, Battery)",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_screenshot",
    description: "Take a screenshot and save it to Termux",
    inputSchema: {
      type: "object",
      properties: {
        filename: { type: "string", description: "Optional filename (default: screenshot_TIMESTAMP.png)" }
      }
    }
  },
  {
    name: "adb_keyevent",
    description: "Send a key event to the device",
    inputSchema: {
      type: "object",
      properties: {
        keycode: { type: "integer", description: "Android keycode (e.g., 3 for Home, 4 for Back)" }
      },
      required: ["keycode"]
    }
  },
  {
    name: "adb_push",
    description: "Push a file from Termux to the device",
    inputSchema: {
      type: "object",
      properties: {
        local_path: { type: "string", description: "Local file path in Termux" },
        remote_path: { type: "string", description: "Remote path on device (default: /sdcard/)" }
      },
      required: ["local_path"]
    }
  },
  {
    name: "adb_pull",
    description: "Pull a file from the device to Termux",
    inputSchema: {
      type: "object",
      properties: {
        remote_path: { type: "string", description: "Remote file path on device" },
        local_path: { type: "string", description: "Local destination path in Termux (default: .)" }
      },
      required: ["remote_path"]
    }
  },
  {
    name: "adb_pair",
    description: "Pair with a device using a pairing code",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "IP:Port for pairing (e.g., localhost:42351)" },
        code: { type: "string", description: "6-digit pairing code" }
      },
      required: ["target", "code"]
    }
  },
  {
    name: "adb_install",
    description: "Install an APK file on the device",
    inputSchema: {
      type: "object",
      properties: {
        local_path: { type: "string", description: "Local path to APK in Termux" }
      },
      required: ["local_path"]
    }
  },
  {
    name: "adb_auto_connect",
    description: "Automatically discover (mDNS/socket scan) and connect to local ADB Wireless Debugging port",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_full_auto_setup",
    description: "Attempt full automatic setup: mDNS discovery, reconnect, root-enable, or socket scan",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_setup_self_connection",
    description: "Instructions for the 'Self-Connect Hack' to get shell access without root",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_open_wireless_settings",
    description: "Open Wireless Debugging settings on the device",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_trigger_pairing_flow",
    description: "Open settings and provide instructions for Wireless Debugging pairing",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_open_hotspot_settings",
    description: "Open Hotspot (Tethering) settings on the device to enable Virtual WiFi",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_open_wifi_direct_settings",
    description: "Open WiFi Direct settings to help unlock Wireless Debugging toggle",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_pair_and_connect",
    description: "Pair with a device AND automatically discover the connection port to finish setup",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "IP:Port for pairing (e.g., localhost:42351)" },
        code: { type: "string", description: "6-digit pairing code" }
      },
      required: ["target", "code"]
    }
  },
  {
    name: "adb_check_wifi_status",
    description: "Check if WiFi or Hotspot is active (returns ACTIVE or INACTIVE)",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_smart_orchestrator",
    description: "High-level orchestrator for the Smart Agent setup flow",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["status", "prepare-hotspot", "prepare-wifi-direct", "open-wireless", "connect", "unlock-phantom"],
          description: "The setup step to perform"
        },
        arg1: { type: "string", description: "Optional: IP:Port for pairing" },
        arg2: { type: "string", description: "Optional: Pairing code" }
      },
      required: ["mode"]
    }
  },
  {
    name: "adb_health_check",
    description: "Check the health, mDNS discovery, and connectivity status of the ADB environment",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_doctor",
    description: "Fix common ADB issues (offline devices, connection hangs) and auto-reconnect",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_get_potential_ips",
    description: "Get potential IP addresses for the device (WiFi IP and 127.0.0.1)",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_mdns_discover",
    description: "Discover active Android 11-15 Wireless Debugging connect & pairing ports via ADB mDNS",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "adb_unlock_phantom_limit",
    description: "Disable Android 12-15 Phantom Process Killer (32 child process ceiling) without Root via Wireless ADB",
    inputSchema: { type: "object", properties: {} }
  }
];

function callTool(name, args) {
  args = args || {};
  switch (name) {
    case "adb_connect": {
      const target = String(args.target || "localhost:5555").trim();
      if (target.startsWith("-") || !/^[a-zA-Z0-9._:-]+$/.test(target)) {
        return textResult("Error: Invalid target address.");
      }
      return textResult(runShell(`adb connect ${shQuote(target)}`));
    }
    case "adb_devices":
      return textResult(runShell("adb devices -l") || "No devices found.");
    case "adb_shell":
      return textResult(runShell(`adb shell ${shQuote(args.command || "echo ok")}`) || "Command returned no output.");
    case "adb_list_packages":
      return textResult(runShell("adb shell pm list packages") || "No packages found.");
    case "adb_list_apps": {
      const f = args.filter || "all";
      let flag = "";
      if (f === "user") flag = "-3";
      else if (f === "system") flag = "-s";
      else if (f === "enabled") flag = "-e";
      else if (f === "disabled") flag = "-d";
      return textResult(runShell(`adb shell pm list packages ${flag}`) || `No ${f} packages found.`);
    }
    case "adb_app_info": {
      const pkg = String(args.package || "").trim();
      if (!/^[a-zA-Z0-9_.]+$/.test(pkg)) {
        return textResult("Error: Invalid package name.");
      }
      const out = runShell(`adb shell dumpsys package ${shQuote(pkg)} | grep -E 'versionName=|firstInstallTime=|lastUpdateTime=|userId=' | head -n 20`);
      return textResult(out || "Package not found or no info available.");
    }
    case "adb_device_info":
      return textResult(runShell(`bash -c 'source "$1" && get_device_info' _ ${shQuote(LIB_PATH)}`));
    case "adb_screenshot": {
      const rawName = String(args.filename || `screenshot_${Math.floor(Date.now() / 1000)}.png`).split("/").pop();
      const safeBase = rawName.replace(/[^a-zA-Z0-9_.-]/g, "_") || "screenshot.png";
      if (safeBase === "." || safeBase === ".." || safeBase.includes("..")) {
        return textResult("Error: Invalid screenshot filename.");
      }
      const localDest = `${HOME}/${safeBase}`;
      const out = runShell(`umask 077 && adb exec-out screencap -p > ${shQuote(localDest)}`);
      return textResult(`Screenshot saved to ${localDest}\n${out}`);
    }
    case "adb_keyevent": {
      const code = parseInt(args.keycode ?? 3, 10) || 3;
      return textResult(runShell(`adb shell input keyevent ${code}`));
    }
    case "adb_push": {
      const lp = String(args.local_path || "").trim();
      const rp = String(args.remote_path || "/sdcard/").trim();
      if (!lp || lp.startsWith("-") || rp.startsWith("-") || rp.includes("..") || /[\x00-\x1f]/.test(rp)) {
        return textResult("Error: Invalid file path.");
      }
      if (isSensitivePath(lp)) {
        return textResult(`Error: Blocked sensitive local path: ${lp}`);
      }
      return textResult(runShell(`adb push -- ${shQuote(expandHomePath(lp))} ${shQuote(rp)}`));
    }
    case "adb_pull": {
      const rp = String(args.remote_path || "").trim();
      const lp = String(args.local_path || ".").trim();
      if (!rp || rp.startsWith("-") || lp.startsWith("-") || rp.includes("..") || /[\x00-\x1f]/.test(rp)) {
        return textResult("Error: Invalid file path.");
      }
      if (isSensitivePath(lp)) {
        return textResult(`Error: Blocked sensitive local destination: ${lp}`);
      }
      return textResult(runShell(`adb pull -- ${shQuote(rp)} ${shQuote(expandHomePath(lp))}`));
    }
    case "adb_pair": {
      const target = String(args.target || "").trim();
      const code = String(args.code || "").trim();
      if (!target || target.startsWith("-") || !/^[a-zA-Z0-9._:-]+$/.test(target) || !/^[0-9]{6}$/.test(code)) {
        return textResult("Error: Invalid pairing target or 6-digit code.");
      }
      return textResult(runShell(`adb pair ${shQuote(target)} ${shQuote(code)}`));
    }
    case "adb_install": {
      const lp = String(args.local_path || "").trim();
      if (!lp || lp.startsWith("-") || isSensitivePath(lp)) {
        return textResult("Error: Invalid APK path.");
      }
      return textResult(runShell(`adb install -- ${shQuote(expandHomePath(lp))}`));
    }
    case "adb_auto_connect": {
      const out = runShell(`bash -c 'source "$1" && auto_connect && echo "ACTIVE_CONN=$(get_last_conn)"' _ ${shQuote(LIB_PATH)}`);
      return textResult(out.includes("ACTIVE_CONN=") ? `Successfully auto-connected: ${out}` : `Auto-connect failed.\n${out}`);
    }
    case "adb_full_auto_setup": {
      const out = runShell(`bash -c 'source "$1" && full_auto_setup && echo "SETUP_OK"' _ ${shQuote(LIB_PATH)}`);
      return textResult(out.includes("SETUP_OK") ? "Automatic setup successful. Device connected." : `Automatic setup failed.\n${out}`);
    }
    case "adb_setup_self_connection":
      return textResult("Run 'adb-activate' or use 'adb_trigger_pairing_flow' followed by 'adb_pair_and_connect' with your 6-digit Wireless Debugging code.");
    case "adb_open_wireless_settings":
      runShell(`bash -c 'source "$1" && open_wireless_debug_settings' _ ${shQuote(LIB_PATH)}`);
      return textResult("Opened Wireless Debugging settings.");
    case "adb_trigger_pairing_flow": {
      const mdnsPair = runShell(`bash -c 'source "$1" && open_pairing_dialog && discover_adb_mdns_pairing' _ ${shQuote(LIB_PATH)}`);
      return textResult(
        `Wireless Debugging settings opened.\nDiscovered mDNS Pairing Endpoint: ${mdnsPair || "tap 'Pair device with pairing code' on screen"}.\nProvide the IP:Port and 6-digit code to adb_pair_and_connect.`
      );
    }
    case "adb_open_hotspot_settings":
      runShell(`bash -c 'source "$1" && open_hotspot_settings' _ ${shQuote(LIB_PATH)}`);
      return textResult("Opened Hotspot settings.");
    case "adb_open_wifi_direct_settings":
      runShell(`bash -c 'source "$1" && open_wifi_direct_settings' _ ${shQuote(LIB_PATH)}`);
      return textResult("Opened WiFi Direct settings.");
    case "adb_pair_and_connect": {
      const target = String(args.target || "").trim();
      const code = String(args.code || "").trim();
      if (!target || target.startsWith("-") || !/^[a-zA-Z0-9._:-]+$/.test(target) || !/^[0-9]{6}$/.test(code)) {
        return textResult("Error: Invalid pairing target or 6-digit code.");
      }
      return textResult(runShell(`bash -c 'source "$1" && pair_and_connect "$2" "$3"' _ ${shQuote(LIB_PATH)} ${shQuote(target)} ${shQuote(code)}`));
    }
    case "adb_check_wifi_status": {
      const ok = runShell(`bash -c 'source "$1" && check_wifi_active && echo ACTIVE || echo INACTIVE' _ ${shQuote(LIB_PATH)}`);
      return textResult(`WiFi/Hotspot is ${ok}.`);
    }
    case "adb_smart_orchestrator": {
      const mode = ["status", "prepare-hotspot", "prepare-wifi-direct", "open-wireless", "connect", "unlock-phantom"].includes(args.mode) ? args.mode : "status";
      const a1 = String(args.arg1 || "").trim();
      const a2 = String(args.arg2 || "").trim();
      if (a1 && (a1.startsWith("-") || !/^[a-zA-Z0-9._:-]+$/.test(a1))) {
        return textResult("Error: Invalid arg1 target.");
      }
      if (a2 && !/^[0-9]{6}$/.test(a2)) {
        return textResult("Error: Invalid arg2 pairing code.");
      }
      return textResult(runShell(`${shQuote(BASE_DIR + "/bin/smart-connect.sh")} ${shQuote(mode)} ${shQuote(a1)} ${shQuote(a2)}`));
    }
    case "adb_health_check": {
      const adbBin = runShell("command -v adb");
      const devOut = runShell("adb devices");
      const lines = devOut.split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
      const ip = runShell(`bash -c 'source "$1" && get_wifi_ip' _ ${shQuote(LIB_PATH)}`);
      const mdns = runShell(`bash -c 'source "$1" && discover_adb_mdns_target' _ ${shQuote(LIB_PATH)}`);
      return textResult(
        [
          `ADB Binary: ${adbBin ? "OK (" + adbBin + ")" : "MISSING (pkg install android-tools)"}`,
          `Connected Devices: ${lines.length}`,
          `mDNS Wireless Target: ${mdns || "None broadcast"}`,
          `Network IP: ${ip || "127.0.0.1"}`
        ].join("\n")
      );
    }
    case "adb_doctor": {
      const out = runShell(`bash -c 'adb disconnect >/dev/null 2>&1; adb kill-server >/dev/null 2>&1; adb start-server >/dev/null 2>&1; source "$1" && auto_connect && echo RECONNECTED || echo MANUAL_NEEDED' _ ${shQuote(LIB_PATH)}`);
      return textResult(`ADB Server restarted.\nStatus: ${out}`);
    }
    case "adb_get_potential_ips": {
      const ip = runShell(`bash -c 'source "$1" && get_wifi_ip' _ ${shQuote(LIB_PATH)}`);
      const list = ip && ip !== "localhost" ? [ip, "127.0.0.1"] : ["127.0.0.1"];
      return textResult(`Potential IPs for pairing: ${list.join(", ")}`);
    }
    case "adb_mdns_discover": {
      const raw = runShell("adb mdns services");
      return textResult(raw || "No mDNS ADB services currently broadcast.");
    }
    case "adb_unlock_phantom_limit": {
      const out = runShell(`bash -c 'source "$1" && unlock_phantom_processes' _ ${shQuote(LIB_PATH)}`);
      return textResult(out || "Failed to unlock phantom process limit. Ensure ADB device is connected.");
    }
    default:
      return textResult(`Unknown tool: ${name}`);
  }
}

let useContentLengthFraming = false;

function utf8ByteLength(str) {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdfff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function decodeUtf8(bytes, len) {
  let out = "";
  let i = 0;
  while (i < len) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < len) {
      const b1 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | b1);
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | (b1 << 6) | b2);
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      const b3 = bytes[i++] & 0x3f;
      const cp = (((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function sendResponse(obj) {
  const body = JSON.stringify(obj);
  if (useContentLengthFraming) {
    std.out.puts(`Content-Length: ${utf8ByteLength(body)}\r\n\r\n${body}`);
  } else {
    std.out.puts(body + "\n");
  }
  std.out.flush();
}

function handleRpc(req) {
  if (!req || typeof req !== "object") return;
  const id = req.id;
  const method = req.method;
  const params = req.params || {};

  if (id === undefined || id === null || method === "notifications/initialized") return;

  let response;
  if (method === "initialize") {
    response = {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: {
          name: "adb-manager-mcp",
          version: "2.0.0"
        }
      }
    };
  } else if (method === "ping") {
    response = { jsonrpc: "2.0", id, result: {} };
  } else if (method === "tools/list") {
    response = {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS }
    };
  } else if (method === "resources/list") {
    response = { jsonrpc: "2.0", id, result: { resources: [] } };
  } else if (method === "prompts/list") {
    response = { jsonrpc: "2.0", id, result: { prompts: [] } };
  } else if (method === "tools/call") {
    try {
      const content = callTool(params.name, params.arguments);
      response = {
        jsonrpc: "2.0",
        id,
        result: { content }
      };
    } catch (err) {
      response = {
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: String(err.message || err) }
      };
    }
  } else {
    response = {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method ${method} not found` }
    };
  }

  if (response) {
    sendResponse(response);
  }
}

const MAX_CONTENT_LENGTH = 10 * 1024 * 1024;

while (!std.in.eof()) {
  const line = std.in.getline();
  if (line === null) break;
  const trimmed = line.trim();
  if (!trimmed) continue;

  if (trimmed.toLowerCase().startsWith("content-length:")) {
    useContentLengthFraming = true;
    const len = parseInt(trimmed.split(":")[1].trim(), 10);
    while (!std.in.eof()) {
      const hline = std.in.getline();
      if (hline === null || hline.trim() === "") break;
    }
    if (len > 0 && len <= MAX_CONTENT_LENGTH) {
      const buf = new Uint8Array(len);
      let offset = 0;
      while (offset < len && !std.in.eof()) {
        const n = std.in.read(buf.buffer, offset, len - offset);
        if (n <= 0) break;
        offset += n;
      }
      if (offset > 0) {
        try {
          handleRpc(JSON.parse(decodeUtf8(buf, offset)));
        } catch (_) {}
      }
    }
    continue;
  }

  if (trimmed.startsWith("{")) {
    try {
      handleRpc(JSON.parse(trimmed));
    } catch (_) {}
  }
}
