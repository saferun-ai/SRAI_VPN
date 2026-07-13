import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, NavLink, Route, Routes } from "react-router-dom";
import type {
  ConfigSchema,
  ConfigSchemaOption,
  DispatchManagedItem,
  DispatchSubscriptionState,
  ExitMap,
  ExitSetupStatus,
  ManagedExitState,
  NodeMode,
  RpcEnvelope,
  SummaryStatusResult,
} from "./api";
import { api } from "./api";
import { isTruthyIni, normalizeValues, parseIni, setValue, stringifyIni, type ConfigValues } from "./ini";

type ConfigTab = "structured" | "raw";
type RoleMode = NodeMode;
type LogLevelTone = "trace" | "debug" | "info" | "warning" | "error" | "critical" | "neutral";
type DashboardState = "stopped" | "fault" | "building" | "ready";
type BadgeTone = "ok" | "warn" | "danger" | "off" | "neutral";
type StatusBadgeItem = { label: string; value: string; tone: BadgeTone };
type ToastTone = "success" | "error";
type StepTone = "idle" | "active" | "done" | "warn" | "error";
type DispatchRangeGroup = {
  range: string;
  activeItem: DispatchManagedItem | null;
  candidateItems: DispatchManagedItem[];
  selectionMode: "auto" | "manual";
  preferredExit: string;
};
type DispatchRemoteSessionMetric = {
  remoteIdentity: string;
  estimatedRttMs: number;
  readyToSend: boolean;
};
type ManagedExitDraft = {
  dispatch_control_url: string;
  traffic_server_url: string;
  node_id: string;
  name: string;
  region: string;
  exit: string;
  range: string;
  priority: string;
  node_pool_id: string;
};

function buildManagedExitDraft(source?: ManagedExitState | null): ManagedExitDraft {
  return {
    dispatch_control_url: source?.dispatch_control_url ?? source?.dispatch_api_url ?? "",
    traffic_server_url: source?.traffic_server_url ?? "",
    node_id: source?.node_id ?? "",
    name: source?.name ?? "",
    region: source?.region ?? "",
    exit: source?.exit ?? "",
    range: source?.range ?? "0.0.0.0/0",
    priority: String(source?.priority ?? 100),
    node_pool_id: source?.node_pool_id ?? "",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function extractDefaultService(status: Record<string, unknown>): Record<string, unknown> | null {
  if (!isRecord(status.services)) return null;
  const serviceDefault = status.services.default;
  return isRecord(serviceDefault) ? serviceDefault : null;
}

function extractStatusResult(status: unknown): SummaryStatusResult {
  if (!status || typeof status !== "object") return {};
  const root = status as Record<string, unknown>;
  const base = isRecord(root.result) ? { ...root.result } : { ...root };
  const serviceDefault = extractDefaultService(base);
  const paths = isRecord(base.paths) ? base.paths : null;
  const links = isRecord(base.links) ? base.links : null;

  if (isRecord(root.result) && typeof base.running !== "boolean")
    base.running = true;
  if (serviceDefault) {
    if (typeof serviceDefault.networkReady === "boolean")
      base.networkReady = serviceDefault.networkReady;
    if (typeof serviceDefault.identity === "string")
      base.identity = serviceDefault.identity;
    if (isRecord(serviceDefault.exitMap))
      base.exitMap = serviceDefault.exitMap;
  }

  if (typeof base.identity !== "string" && typeof base.lokiAddress === "string")
    base.identity = base.lokiAddress;
  if (typeof base.numPeersConnected !== "number" && links && Array.isArray(links.outbound))
    base.numPeersConnected = links.outbound.length;
  if (typeof base.numPathsBuilt !== "number" && paths && Array.isArray(paths.established))
    base.numPathsBuilt = paths.established.length;
  if (typeof base.networkReady !== "boolean") {
    const builtPaths = typeof base.numPathsBuilt === "number" ? base.numPathsBuilt : 0;
    const peers = typeof base.numPeersConnected === "number" ? base.numPeersConnected : 0;
    base.networkReady = builtPaths > 0 || peers > 0;
  }

  return base as SummaryStatusResult;
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

function detectRawIssues(raw: string): string[] {
  const issues: string[] = [];
  let section = "";
  for (const [idx, lineRaw] of raw.split(/\r?\n/).entries()) {
    const line = lineRaw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1).trim();
      continue;
    }
    if (!section) {
      issues.push(`line ${idx + 1}: key-value appears before any [section]`);
      continue;
    }
    if (!line.includes("=")) issues.push(`line ${idx + 1}: invalid key-value syntax`);
  }
  return issues;
}

function optionInputType(option: ConfigSchemaOption): "bool" | "number" | "multi" | "text" {
  const d = option.default.trim().toLowerCase();
  if (option.multi) return "multi";
  if (d === "true" || d === "false") return "bool";
  if (/^-?\d+$/.test(option.default.trim())) return "number";
  return "text";
}

function schemaFromRawConfig(raw: string): ConfigSchema {
  const parsed = parseIni(raw);
  return {
    sections: parsed.sectionOrder.map((sectionName) => ({
      name: sectionName,
      options: Object.entries(parsed.values[sectionName] ?? {}).map(([key, vals]) => ({
        key,
        default: vals[0] ?? "",
        comments: [],
        multi: vals.length > 1,
      })),
    })),
  };
}

function filterSchemaForRole(schema: ConfigSchema, roleMode: RoleMode): ConfigSchema {
  const clientHiddenSections = new Set(["router", "lokid", "links"]);
  const exitHiddenSections = new Set(["dns"]);
  const clientNetworkHidden = new Set(["exit"]);
  const exitNetworkHidden = new Set(["exit-node", "exit-auth"]);

  const sections = schema.sections
    .map((section) => {
      const sectionName = section.name.toLowerCase();
      if (roleMode === "Client" && clientHiddenSections.has(sectionName)) return null;
      if (roleMode === "ExitNode" && exitHiddenSections.has(sectionName)) return null;

      const options = section.options.filter((option) => {
        const key = option.key.toLowerCase();
        if (sectionName === "network") {
          if (roleMode === "Client" && clientNetworkHidden.has(key)) return false;
          if (roleMode === "ExitNode" && exitNetworkHidden.has(key)) return false;
        }
        return true;
      });

      if (!options.length) return null;
      return { ...section, options };
    })
    .filter((section): section is ConfigSchemaSection => Boolean(section));

  return { sections };
}

function deriveDashboardState(
    rpcConnected: boolean,
    managedDaemonRunning: boolean,
    status: SummaryStatusResult,
): DashboardState {
  if (rpcConnected && status.running) {
    if (!status.networkReady)
      return "building";
    return "ready";
  }
  if (managedDaemonRunning)
    return "fault";
  if (rpcConnected)
    return "building";
  return "stopped";
}

function stateTone(state: DashboardState): "off" | "danger" | "warn" | "ok" {
  switch (state) {
    case "fault":
      return "danger";
    case "building":
      return "warn";
    case "ready":
      return "ok";
    default:
      return "off";
  }
}

function dotTone(state: DashboardState): "off" | "danger" | "warn" | "on" {
  switch (state) {
    case "fault":
      return "danger";
    case "building":
      return "warn";
    case "ready":
      return "on";
    default:
      return "off";
  }
}

function powerTone(state: DashboardState): "is-off" | "is-fault" | "is-warn" | "is-on" {
  switch (state) {
    case "fault":
      return "is-fault";
    case "building":
      return "is-warn";
    case "ready":
      return "is-on";
    default:
      return "is-off";
  }
}

function visualPowerTone(state: DashboardState, busyDaemon: boolean, running: boolean): "is-off" | "is-fault" | "is-warn" | "is-on" {
  if (busyDaemon && !running) return "is-on";
  return powerTone(state);
}

function stateLabel(state: DashboardState, hasExitRoute: boolean): string {
  switch (state) {
    case "fault":
      return "Fault";
    case "building":
      return "Building";
    case "ready":
      return hasExitRoute ? "Ready (VPN)" : "Ready";
    default:
      return "Stopped";
  }
}

function statusHeadline(state: DashboardState, hasExitRoute: boolean): string {
  if (state === "stopped") return "Lokinet stopped";
  if (state === "fault") return "Lokinet process running, RPC unavailable";
  if (state === "building") return "Lokinet running, building paths";
  if (hasExitRoute) return "Connected in VPN mode";
  return "Connected to Lokinet";
}

function dispatchFeedTone(feedStatus: string | null | undefined): BadgeTone {
  if (!feedStatus) return "off";
  if (feedStatus === "active") return "ok";
  if (feedStatus === "quota_exceeded" || feedStatus === "expired" || feedStatus === "cancelled")
    return "danger";
  return "warn";
}

function dispatchApplyTone(applyStatus: string | null | undefined): BadgeTone {
  if (!applyStatus || applyStatus === "pending") return "off";
  if (applyStatus === "applied" || applyStatus === "cleared") return "ok";
  if (applyStatus === "pending_rpc") return "warn";
  return "danger";
}

function dispatchApplyLabel(applyStatus: string | null | undefined): string {
  switch (applyStatus) {
    case "applied":
      return "Applied";
    case "pending_rpc":
      return "Waiting for Lokinet RPC";
    case "cleared":
      return "Cleared";
    case "feed_error":
      return "Feed error";
    default:
      return "Pending";
  }
}

function formatByteCount(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "N/A";
  if (bytes === 0) return "0 B";

  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const digits = value >= 100 || unitIndex === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unitIndex]}`;
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "N/A";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function dispatchQuotaTone(
  feedStatus: string | null | undefined,
  remainingBytes: number | null | undefined,
  totalBytes: number | null | undefined,
): BadgeTone {
  if (feedStatus === "quota_exceeded") return "danger";
  if (typeof remainingBytes !== "number" || !Number.isFinite(remainingBytes)) return "neutral";
  if (remainingBytes <= 0) return "danger";
  if (typeof totalBytes !== "number" || !Number.isFinite(totalBytes) || totalBytes <= 0) return "ok";
  if (remainingBytes / totalBytes <= 0.1) return "warn";
  return "ok";
}

function dispatchItemLabel(item: DispatchManagedItem): string {
  return item.name?.trim() ? item.name : item.exit;
}

function dispatchCandidateMatches(item: DispatchManagedItem, query: string): boolean {
  if (!query) return true;
  const haystack = [item.name, item.region, item.exit, item.range, item.token_id]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function extractRemoteSessionMetrics(status: SummaryStatusResult): DispatchRemoteSessionMetric[] {
  const serviceDefault = extractDefaultService(status as Record<string, unknown>);
  if (!serviceDefault || !Array.isArray(serviceDefault.remoteSessions)) return [];

  const sessions: DispatchRemoteSessionMetric[] = [];
  for (const entry of serviceDefault.remoteSessions) {
    if (!isRecord(entry)) continue;
    const remoteIdentity = typeof entry.remoteIdentity === "string" ? entry.remoteIdentity.trim() : "";
    const estimatedRttRaw = entry.estimatedRTT;
    const estimatedRttMs =
      typeof estimatedRttRaw === "number" ? estimatedRttRaw : Number.parseInt(String(estimatedRttRaw ?? ""), 10);
    if (!remoteIdentity || !Number.isFinite(estimatedRttMs) || estimatedRttMs <= 0) continue;

    sessions.push({
      remoteIdentity,
      estimatedRttMs,
      readyToSend: entry.readyToSend === true,
    });
  }

  return sessions;
}

function buildRemoteRttIndex(status: SummaryStatusResult): Map<string, number> {
  const sessions = extractRemoteSessionMetrics(status);
  const readySessions = sessions.filter((entry) => entry.readyToSend);
  const preferred = readySessions.length ? readySessions : sessions;
  const index = new Map<string, number>();

  for (const session of preferred) {
    const current = index.get(session.remoteIdentity);
    if (current === undefined || session.estimatedRttMs < current) {
      index.set(session.remoteIdentity, session.estimatedRttMs);
    }
  }

  return index;
}

function StatusBadge({ label, value, tone }: { label: string; value: string; tone: BadgeTone }) {
  return (
    <div className={`split-chip ${tone}`}>
      <span className="chip-label">{label}</span>
      <span className="chip-value">{value}</span>
    </div>
  );
}

function StatusRibbon({ items }: { items: StatusBadgeItem[] }) {
  const ribbonRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const ribbon = ribbonRef.current;
    if (!ribbon) return;

    const measure = () => {
      ribbon.style.removeProperty("--status-badge-width");
      const chips = Array.from(ribbon.querySelectorAll<HTMLElement>(".split-chip"));
      if (!chips.length) return;

      const widest = Math.ceil(
          chips.reduce((max, chip) => Math.max(max, chip.getBoundingClientRect().width), 0),
      );

      if (widest > 0) {
        ribbon.style.setProperty("--status-badge-width", `${widest}px`);
      }
    };

    const raf = window.requestAnimationFrame(measure);
    const onResize = () => measure();
    window.addEventListener("resize", onResize);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [items]);

  return (
    <section className="panel status-ribbon" ref={ribbonRef}>
      {items.map((item) => (
        <StatusBadge
          key={`${item.label}:${item.value}:${item.tone}`}
          label={item.label}
          value={item.value}
          tone={item.tone}
        />
      ))}
    </section>
  );
}

function NotificationToast({
  tone,
  message,
  onClose,
  autoDismissMs,
}: {
  tone: ToastTone;
  message: string;
  onClose: () => void;
  autoDismissMs?: number;
}) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!autoDismissMs || paused) return;
    const timer = window.setTimeout(onClose, autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [autoDismissMs, onClose, paused]);

  return (
    <article
      className={`toast-card ${tone}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="toast-meta">
        <div className="toast-meta-left">
          <span className="toast-dot" aria-hidden="true" />
          <span className="toast-app">SAFERUN</span>
          <span className="toast-kind">{tone === "error" ? "Error" : "Notification"}</span>
        </div>
        <button type="button" className="toast-close" onClick={onClose} aria-label="Dismiss notification">
          ×
        </button>
      </div>
      <p className="toast-message">{message}</p>
    </article>
  );
}

function InfoHint({ label, content }: { label: string; content: string }) {
  return (
    <span className="info-hint">
      <button type="button" className="info-hint-trigger" aria-label={label}>
        ?
      </button>
      <span className="info-hint-bubble" role="tooltip">
        {content}
      </span>
    </span>
  );
}

function AddressStrip({
  label,
  value,
  hint,
  actionLabel,
  tone,
  onAction,
  disabled,
}: {
  label: string;
  value: string;
  hint: string;
  actionLabel: string;
  tone: "identity" | "exit";
  onAction: () => void;
  disabled: boolean;
}) {
  return (
    <div className={`address-strip ${tone} ${disabled ? "is-empty" : ""}`}>
      <div className="address-strip-label">{label}</div>
      <div className="address-strip-main">
        <code className="address-strip-value">{value || "unavailable"}</code>
        <p className="address-strip-hint">{hint}</p>
      </div>
      <button className="address-strip-action" onClick={onAction} disabled={disabled}>
        {actionLabel}
      </button>
    </div>
  );
}

function ConnectionStepper({ steps }: { steps: { label: string; tone: StepTone }[] }) {
  return (
    <div
      className="connection-stepper"
      aria-label="Lokinet connection progress"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(92px, 1fr))` }}
    >
      {steps.map((step, index) => (
        <div className="connection-step" key={step.label}>
          <span className={`step-node ${step.tone}`} />
          <span className="step-label">{step.label}</span>
          {index < steps.length - 1 && <span className={`step-line ${step.tone}`} />}
        </div>
      ))}
    </div>
  );
}

function HomeStatusLine({
  state,
  hasExitRoute,
  activeExitName,
  roleMode,
  savedRoleMode,
  managedExitActive,
}: {
  state: DashboardState;
  hasExitRoute: boolean;
  activeExitName: string;
  roleMode: RoleMode;
  savedRoleMode: RoleMode;
  managedExitActive: boolean;
}): JSX.Element | null {
  if (roleMode !== savedRoleMode) {
    return (
      <div className="home-status-line building">
        <span className="home-status-dot" />
        <span>{`Viewing ${roleMode}. Saved config is ${savedRoleMode}. Apply mode in Config before starting.`}</span>
      </div>
    );
  }

  if (state === "stopped") return null;

  const text =
    roleMode === "ExitNode"
      ? managedExitActive
        ? "Serving as exitnode"
        : state === "ready"
          ? "Lokinet connected, registration needed"
          : state === "building"
            ? "Building Lokinet path"
            : "Exitnode is stopped"
      : state === "ready"
        ? hasExitRoute
          ? `Connected via ${activeExitName || "selected exitnode"}`
          : "Connected to Lokinet, no exitnode selected"
        : state === "building"
          ? "Building Lokinet path"
          : "Client is stopped";

  return (
    <div className={`home-status-line ${state}`}>
      <span className="home-status-dot" />
      <span>{text}</span>
    </div>
  );
}

function prettyJson(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

function parseIniLine(line: string): { key: string; value: string } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) return null;
  const eq = trimmed.indexOf("=");
  if (eq <= 0) return null;
  return { key: trimmed.slice(0, eq).trim(), value: trimmed.slice(eq + 1).trim() };
}

function hasIniKey(content: string, section: string, key: string): boolean {
  let currentSection = "";
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[") && line.endsWith("]")) {
      currentSection = line.slice(1, -1).trim();
      continue;
    }
    if (currentSection !== section) continue;
    const parsed = parseIniLine(raw);
    if (parsed?.key === key) return true;
  }
  return false;
}

function readIniValue(content: string, section: string, key: string): string {
  let currentSection = "";
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[") && line.endsWith("]")) {
      currentSection = line.slice(1, -1).trim();
      continue;
    }
    if (currentSection !== section) continue;
    const parsed = parseIniLine(raw);
    if (parsed?.key === key) return parsed.value;
  }
  return "";
}

function replaceIniValues(content: string, section: string, key: string, values: string[]): string {
  const lines = content.split(/\r?\n/);
  let currentSection = "";
  const kept: string[] = [];
  let sectionStart = -1;
  let insertAt = -1;
  let foundSection = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trim();
    if (line.startsWith("[") && line.endsWith("]")) {
      if (currentSection === section && insertAt < 0) insertAt = kept.length;
      currentSection = line.slice(1, -1).trim();
      if (currentSection === section) {
        foundSection = true;
        sectionStart = kept.length;
      }
      kept.push(raw);
      continue;
    }
    const parsed = parseIniLine(raw);
    if (currentSection === section && parsed?.key === key) continue;
    kept.push(raw);
  }
  if (currentSection === section && insertAt < 0) insertAt = kept.length;

  const nextValues = values.length ? values : [""];
  const newLines = nextValues.map((value) => `${key}=${value}`);
  if (foundSection) {
    kept.splice(insertAt >= 0 ? insertAt : sectionStart + 1, 0, ...newLines);
    return kept.join("\n");
  }

  if (kept.length > 0 && kept[kept.length - 1].trim() !== "") kept.push("");
  kept.push(`[${section}]`, ...newLines);
  return kept.join("\n");
}

function detectRoleModeFromRaw(raw: string): RoleMode {
  const networkExit = readIniValue(raw, "network", "exit");
  const routerExit = readIniValue(raw, "router", "exit");
  return isTruthyIni(networkExit) || isTruthyIni(routerExit) ? "ExitNode" : "Client";
}

function rpcErrorOrResult(envelope: RpcEnvelope): { ok: boolean; message: string } {
  if (typeof envelope.error === "string" && envelope.error.length > 0) return { ok: false, message: envelope.error };
  return { ok: true, message: prettyJson(envelope.result ?? envelope) };
}

function classifyLogTone(level: string): LogLevelTone {
  if (level === "trace" || level === "debug" || level === "info" || level === "warning" || level === "error" || level === "critical")
    return level;
  return "neutral";
}

function parseLogLine(line: string): {
  stamp: string;
  uptime: string;
  scope: string;
  source: string;
  message: string;
  level: string;
  tone: LogLevelTone;
} {
  const match = line.match(
      /^(?:\[(?<stamp>[^\]]+)])?(?:\s+\[(?<uptime>[^\]]+)])?(?:\s+\[(?:(?<scope>[^:\]]+):)?(?<level>trace|debug|info|warning|error|critical)\|(?<source>[^\]]+)])?\s*(?<message>.*)$/i,
  );

  if (!match?.groups) {
    return {
      stamp: "",
      uptime: "",
      scope: "",
      source: "",
      message: line,
      level: "",
      tone: "neutral",
    };
  }

  const level = (match.groups.level ?? "").toLowerCase();
  return {
    stamp: match.groups.stamp ?? "",
    uptime: match.groups.uptime ?? "",
    scope: match.groups.scope ?? "",
    source: match.groups.source ?? "",
    message: match.groups.message ?? "",
    level,
    tone: classifyLogTone(level),
  };
}

export function App() {
  const [rpcConnected, setRpcConnected] = useState(false);
  const [managedDaemonRunning, setManagedDaemonRunning] = useState(false);
  const [status, setStatus] = useState<SummaryStatusResult>({});
  const [logs, setLogs] = useState<string[]>([]);
  const [exitMap, setExitMap] = useState<ExitMap>({});
  const [configPath, setConfigPath] = useState("lokinet.ini");

  const [schema, setSchema] = useState<ConfigSchema>({ sections: [] });
  const [values, setValues] = useState<ConfigValues>({});
  const [rawConfig, setRawConfig] = useState("");
  const [schemaLoaded, setSchemaLoaded] = useState(false);
  const [schemaLoadError, setSchemaLoadError] = useState("");
  const [configLoaded, setConfigLoaded] = useState(false);
  const [configLoadError, setConfigLoadError] = useState("");
  const [configTab, setConfigTab] = useState<ConfigTab>("structured");
  const [rawIssues, setRawIssues] = useState<string[]>([]);
  const [savedRoleMode, setSavedRoleMode] = useState<RoleMode>("Client");
  const [viewRoleMode, setViewRoleMode] = useState<RoleMode | null>(null);
  const [exitSetup, setExitSetup] = useState<ExitSetupStatus | null>(null);
  const [exitSetupInterface, setExitSetupInterface] = useState("");
  const [managedExit, setManagedExit] = useState<ManagedExitState | null>(null);
  const [managedExitDraft, setManagedExitDraft] = useState<ManagedExitDraft>(buildManagedExitDraft());
  const [managedExitDirty, setManagedExitDirty] = useState(false);
  const [dispatchSubscription, setDispatchSubscription] = useState<DispatchSubscriptionState | null>(null);
  const [subscriptionUrlDraft, setSubscriptionUrlDraft] = useState("");
  const [dispatchCandidateFilter, setDispatchCandidateFilter] = useState("");

  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busyDaemon, setBusyDaemon] = useState(false);
  const [busyConfig, setBusyConfig] = useState(false);
  const [busyExit, setBusyExit] = useState(false);
  const [busyExitSetup, setBusyExitSetup] = useState(false);
  const [busyManagedExit, setBusyManagedExit] = useState(false);
  const [busyDispatchSubscription, setBusyDispatchSubscription] = useState(false);
  const [busySchema, setBusySchema] = useState(false);
  const [busyRpc, setBusyRpc] = useState(false);
  const [followLogs, setFollowLogs] = useState(true);

  const [exitAddr, setExitAddr] = useState("");
  const [exitToken, setExitToken] = useState("");
  const [exitRange, setExitRange] = useState("0.0.0.0/0");

  const [rpcOutput, setRpcOutput] = useState("");
  const [rpcLogsEndpoint, setRpcLogsEndpoint] = useState("unsubscribe");
  const [rpcOverrideJson, setRpcOverrideJson] = useState("{\n  \"network\": {\n    \"exit\": \"false\"\n  }\n}");
  const [rpcReload, setRpcReload] = useState(true);
  const [dnsEndpoint, setDnsEndpoint] = useState("default");
  const [dnsQname, setDnsQname] = useState("localhost.loki");
  const [dnsQtype, setDnsQtype] = useState("1");
  const [snodeKey, setSnodeKey] = useState("");
  const [killEndpoint, setKillEndpoint] = useState("default");
  const [killTargets, setKillTargets] = useState("");
  const [quicConnectEndpoint, setQuicConnectEndpoint] = useState("default");
  const [quicConnectBind, setQuicConnectBind] = useState("127.0.0.1:0");
  const [quicConnectHost, setQuicConnectHost] = useState("");
  const [quicConnectPort, setQuicConnectPort] = useState("443");
  const [quicConnectCloseId, setQuicConnectCloseId] = useState("");
  const [quicListenerEndpoint, setQuicListenerEndpoint] = useState("default");
  const [quicListenerHost, setQuicListenerHost] = useState("127.0.0.1");
  const [quicListenerPort, setQuicListenerPort] = useState("443");
  const [quicListenerSrvProto, setQuicListenerSrvProto] = useState("");
  const [quicListenerCloseId, setQuicListenerCloseId] = useState("");

  const logsRef = useRef<HTMLDivElement>(null);
  const managedExitDirtyRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await api.status();
      setRpcConnected(Boolean(s.rpc_connected));
      setManagedDaemonRunning(Boolean(s.managed_daemon_running));
      setStatus(extractStatusResult(s.status));
    } catch {
      setRpcConnected(false);
      setManagedDaemonRunning(false);
      setStatus({});
    }
  }, []);

  const refreshLogs = useCallback(async () => {
    try {
      const l = await api.logs();
      setLogs(Array.isArray(l.lines) ? l.lines : []);
    } catch {
      setLogs([]);
    }
  }, []);

  const refreshExits = useCallback(async () => {
    try {
      const e = await api.exits();
      setExitMap(e.exitMap ?? {});
    } catch {
      setExitMap({});
    }
  }, []);

  const refreshExitSetup = useCallback(async () => {
    try {
      const setup = await api.getExitSetup();
      setExitSetup(setup);
      setSavedRoleMode(setup.mode ?? "Client");
      setExitSetupInterface((prev) => prev || setup.active_interface || setup.detected_interface || "");
    } catch {
      setExitSetup(null);
    }
  }, []);

  const refreshManagedExit = useCallback(
      async (preserveDraft = false) => {
        try {
          const current = await api.getManagedExit();
          setManagedExit(current);
          if (!preserveDraft || !managedExitDirtyRef.current) {
            setManagedExitDraft(buildManagedExitDraft(current));
            setManagedExitDirty(false);
          }
        } catch {
          setManagedExit(null);
          if (!preserveDraft || !managedExitDirtyRef.current) {
            setManagedExitDraft(buildManagedExitDraft());
            setManagedExitDirty(false);
          }
        }
      },
      [],
  );

  const refreshDispatchSubscription = useCallback(async () => {
    try {
      const subscription = await api.getDispatchSubscription();
      setDispatchSubscription(subscription);
      setSubscriptionUrlDraft(subscription.subscription_url ?? "");
    } catch {
      setDispatchSubscription(null);
    }
  }, []);

  const refreshSchema = useCallback(
      async (refresh = false) => {
        setBusySchema(true);
        try {
          const s = await api.getConfigSchema(refresh);
          const nextSchema = s.schema ?? { sections: [] };
          setSchema(nextSchema);
          setSchemaLoaded(true);
          setSchemaLoadError("");
          if (rawConfig) {
            const parsed = parseIni(rawConfig);
            setValues(normalizeValues(nextSchema, parsed));
          }
        } catch (e) {
          setSchemaLoaded(false);
          setSchemaLoadError(errMsg(e));
          setErr(`Load schema failed: ${errMsg(e)}`);
        } finally {
          setBusySchema(false);
        }
      },
      [rawConfig],
  );

  const refreshConfig = useCallback(
      async () => {
        try {
          const c = await api.getConfig();
          const nextRaw = c.content ?? "";
          setRawConfig(nextRaw);
          setConfigPath(c.path ?? "lokinet.ini");
          setRawIssues(detectRawIssues(nextRaw));
          setConfigLoaded(true);
          setConfigLoadError("");
          const parsed = parseIni(nextRaw);
          setValues(normalizeValues(schema, parsed));
        } catch (e) {
          setConfigLoaded(false);
          setConfigLoadError(errMsg(e));
          setRawIssues([]);
        }
      },
      [schema],
  );

  useEffect(() => {
    void (async () => {
      let nextSchema: ConfigSchema = { sections: [] };
      let nextRaw = "";

      try {
        const schemaRes = await api.getConfigSchema(false);
        nextSchema = schemaRes.schema ?? { sections: [] };
        setSchema(nextSchema);
        setSchemaLoaded(true);
        setSchemaLoadError("");
      } catch (e) {
        setSchemaLoaded(false);
        setSchemaLoadError(errMsg(e));
        setErr(`Schema load failed: ${errMsg(e)}`);
      }

      try {
        const configRes = await api.getConfig();
        nextRaw = configRes.content ?? "";
        setConfigPath(configRes.path ?? "lokinet.ini");
        setRawConfig(nextRaw);
        setRawIssues(detectRawIssues(nextRaw));
        setConfigLoaded(true);
        setConfigLoadError("");
      } catch (e) {
        setConfigLoaded(false);
        setConfigLoadError(errMsg(e));
      }

      if (nextSchema.sections.length || nextRaw) {
        setValues(normalizeValues(nextSchema.sections.length ? nextSchema : schemaFromRawConfig(nextRaw), parseIni(nextRaw)));
      }

      try {
        const setupRes = await api.getExitSetup();
        setExitSetup(setupRes);
        setSavedRoleMode(setupRes.mode ?? "Client");
        setExitSetupInterface(setupRes.active_interface || setupRes.detected_interface || "");
      } catch {
        setExitSetup(null);
      }

      try {
        const managedExitRes = await api.getManagedExit();
        setManagedExit(managedExitRes);
        setManagedExitDraft(buildManagedExitDraft(managedExitRes));
        setManagedExitDirty(false);
      } catch {
        setManagedExit(null);
        setManagedExitDraft(buildManagedExitDraft());
        setManagedExitDirty(false);
      }

      await Promise.all([refreshStatus(), refreshExits(), refreshLogs()]);
      await Promise.all([refreshDispatchSubscription(), refreshManagedExit(true)]);
    })();

    const t = window.setInterval(() => {
      void refreshStatus();
      void refreshExits();
      void refreshLogs();
      void refreshManagedExit(true);
    }, 2000);
    return () => window.clearInterval(t);
  }, [refreshDispatchSubscription, refreshExits, refreshLogs, refreshManagedExit, refreshStatus]);

  useEffect(() => {
    if (!followLogs || !logsRef.current) return;
    logsRef.current.scrollTop = logsRef.current.scrollHeight;
  }, [logs, followLogs]);

  useEffect(() => {
    managedExitDirtyRef.current = managedExitDirty;
  }, [managedExitDirty]);

  useEffect(() => {
    if (!exitSetup) return;
    if (!exitSetupInterface) {
      setExitSetupInterface(exitSetup.active_interface || exitSetup.detected_interface || "");
    }
  }, [exitSetup, exitSetupInterface]);

  const hasExitRoute = Object.keys(exitMap).length > 0;
  const dashboardState = deriveDashboardState(rpcConnected, managedDaemonRunning, status);
  const running = dashboardState !== "stopped";
  const roleMode = viewRoleMode ?? savedRoleMode;
  const modeMismatch = roleMode !== savedRoleMode;
  const draftRoleMode = useMemo(() => detectRoleModeFromRaw(rawConfig), [rawConfig]);
  const exitIdentity = typeof status.identity === "string" ? status.identity : "";
  const exitNodeValue = exitIdentity ? `${exitIdentity}:0.0.0.0/0` : "";
  const dispatchSelectionPreferences = dispatchSubscription?.selection_preferences ?? {};
  const dispatchActiveItems = dispatchSubscription?.managed_items ?? [];
  const dispatchCandidateItems = dispatchSubscription?.candidate_items ?? dispatchActiveItems;
  const dispatchActiveRttIndex = useMemo(() => buildRemoteRttIndex(status), [status]);
  const primaryDispatchActiveItem = dispatchActiveItems[0] ?? null;
  const managedExitRuntime = managedExit?.runtime ?? null;
  const dispatchQuota = dispatchSubscription?.quota ?? null;
  const dispatchQuotaTotalBytes = dispatchQuota?.total_bytes ?? null;
  const dispatchQuotaUsedBytes = dispatchQuota?.used_bytes ?? null;
  const dispatchQuotaRemainingBytes = dispatchQuota?.remaining_bytes ?? null;
  const dispatchManualSelectionCount = Object.values(dispatchSelectionPreferences).filter(
    (selection) => selection?.mode === "manual",
  ).length;
  const dispatchRangeGroups = useMemo<DispatchRangeGroup[]>(() => {
    const normalizedQuery = dispatchCandidateFilter.trim().toLowerCase();
    const groups = new Map<string, DispatchRangeGroup>();
    const activeByRange = new Map(dispatchActiveItems.map((item) => [item.range, item]));

    for (const item of dispatchCandidateItems) {
      if (!dispatchCandidateMatches(item, normalizedQuery)) continue;
      const existing = groups.get(item.range);
      const selection = dispatchSelectionPreferences[item.range];
      if (existing) {
        existing.candidateItems.push(item);
        continue;
      }
      groups.set(item.range, {
        range: item.range,
        activeItem: activeByRange.get(item.range) ?? null,
        candidateItems: [item],
        selectionMode: selection?.mode === "manual" ? "manual" : "auto",
        preferredExit: selection?.preferred_exit ?? "",
      });
    }

    if (!normalizedQuery) {
      for (const item of dispatchActiveItems) {
        if (groups.has(item.range)) continue;
        const selection = dispatchSelectionPreferences[item.range];
        groups.set(item.range, {
          range: item.range,
          activeItem: item,
          candidateItems: [item],
          selectionMode: selection?.mode === "manual" ? "manual" : "auto",
          preferredExit: selection?.preferred_exit ?? "",
        });
      }
    }

    return [...groups.values()]
      .map((group) => ({
        ...group,
        candidateItems: [...group.candidateItems].sort((left, right) => {
          const leftPriority = typeof left.priority === "number" ? left.priority : Number.MAX_SAFE_INTEGER;
          const rightPriority = typeof right.priority === "number" ? right.priority : Number.MAX_SAFE_INTEGER;
          if (leftPriority !== rightPriority) return leftPriority - rightPriority;
          return String(left.exit).localeCompare(String(right.exit));
        }),
      }))
      .sort((left, right) => left.range.localeCompare(right.range));
  }, [dispatchActiveItems, dispatchCandidateFilter, dispatchCandidateItems, dispatchSelectionPreferences]);
  const effectiveSchema = useMemo<ConfigSchema>(() => {
    const baseSchema = schema.sections.length ? schema : schemaFromRawConfig(rawConfig);
    return filterSchemaForRole(baseSchema, roleMode);
  }, [rawConfig, roleMode, schema]);
  const tabLinks =
    roleMode === "ExitNode"
      ? [
          { to: "/", label: "Home", end: true },
          { to: "/exit", label: "Registration" },
          { to: "/config", label: "Config" },
          { to: "/logs", label: "Log" },
        ]
      : [
          { to: "/", label: "Home", end: true },
          { to: "/exit", label: "Subscription" },
          { to: "/config", label: "Config" },
          { to: "/logs", label: "Log" },
        ];
  const clientSteps = useMemo(
    () => [
      {
        label: "Lokinet",
        tone:
          dashboardState === "fault"
            ? "error"
            : running || rpcConnected || managedDaemonRunning
              ? "done"
              : "idle",
      },
      {
        label: "Build Path",
        tone:
          dashboardState === "fault"
            ? "error"
            : dashboardState === "building"
              ? "warn"
              : status.networkReady
                ? "done"
                : "idle",
      },
      {
        label: "Connected",
        tone:
          dashboardState === "ready"
            ? "done"
            : dashboardState === "building"
              ? "warn"
              : dashboardState === "fault"
                ? "error"
                : "idle",
      },
      {
        label: "Exitnode",
        tone: hasExitRoute ? "done" : dashboardState === "ready" ? "warn" : "idle",
      },
    ] satisfies { label: string; tone: StepTone }[],
    [dashboardState, hasExitRoute, managedDaemonRunning, rpcConnected, running, status.networkReady],
  );
  const exitnodeSteps = useMemo(
    () => [
      ...clientSteps.slice(0, 3),
      {
        label: "Registered",
        tone: managedExit?.registered ? "done" : managedExit?.configured ? "warn" : "idle",
      },
      {
        label: "Serving",
        tone: managedExitRuntime?.active ? "done" : managedExit?.registered || managedExitRuntime?.exit_mode ? "warn" : "idle",
      },
    ] satisfies { label: string; tone: StepTone }[],
    [clientSteps, managedExit?.configured, managedExit?.registered, managedExitRuntime?.active, managedExitRuntime?.exit_mode],
  );
  const statusBadgeItems = useMemo<StatusBadgeItem[]>(
      () => [
        {
          label: "State",
          value: stateLabel(dashboardState, hasExitRoute),
          tone: stateTone(dashboardState),
        },
        {
          label: "Daemon",
          value: running ? "Running" : "Stopped",
          tone: running ? "ok" : "off",
        },
        {
          label: "Managed",
          value: managedDaemonRunning ? "Running" : "Idle",
          tone: managedDaemonRunning ? "warn" : "off",
        },
        {
          label: "RPC",
          value: rpcConnected ? "Connected" : "Disconnected",
          tone: rpcConnected ? "ok" : "off",
        },
        {
          label: "Network",
          value: status.networkReady ? "Ready" : "Building paths",
          tone: status.networkReady ? "ok" : "warn",
        },
        {
          label: "Mode",
          value: roleMode,
          tone: roleMode === "ExitNode" ? "warn" : "ok",
        },
        {
          label: "Exit route",
          value: hasExitRoute ? "Mapped" : "None",
          tone: hasExitRoute ? "ok" : "off",
        },
        {
          label: "Peers / Routers",
          value: `${status.numPeersConnected ?? 0} / ${status.numRoutersKnown ?? 0}`,
          tone: "neutral",
        },
      ],
      [
        dashboardState,
        hasExitRoute,
        managedDaemonRunning,
        roleMode,
        rpcConnected,
        running,
        status.networkReady,
        status.numPeersConnected,
        status.numRoutersKnown,
      ],
  );

  const copyText = async (label: string, value: string) => {
    if (!value) {
      setErr(`${label} is unavailable.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setErr("");
      setMsg(`${label} copied.`);
    } catch (e) {
      setErr(`Copy failed: ${errMsg(e)}`);
    }
  };

  const onToggleDaemon = async () => {
    setErr("");
    setMsg("");
    setBusyDaemon(true);
    try {
      if (running) {
        const result = await api.stopLokinet();
        if (!result.ok)
          throw new Error(result.stop_error || "failed to stop lokinet");
        setMsg("Lokinet stop requested.");
      } else {
        const result = await api.startLokinet();
        setMsg(
            result.config_generated
                ? `Lokinet start requested. Default config generated at ${result.config}.`
                : "Lokinet start requested.",
        );
      }
      await Promise.all([refreshStatus(), refreshConfig(), refreshExitSetup()]);
    } catch (e) {
      setErr(`Daemon control failed: ${errMsg(e)}`);
    } finally {
      setBusyDaemon(false);
    }
  };

  const onValueChange = (section: string, option: ConfigSchemaOption, val: string | boolean) => {
    let next: string[];
    const kind = optionInputType(option);
    if (kind === "bool") next = [val ? "true" : "false"];
    else next = [String(val)];
    const merged = setValue(values, section, option.key, next);
    setValues(merged);
    setRawConfig(replaceIniValues(rawConfig, section, option.key, next));
  };

  const onMultiChange = (section: string, key: string, raw: string) => {
    const nextVals = raw
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter((x) => x.length > 0);
    const merged = setValue(values, section, key, nextVals);
    setValues(merged);
    setRawConfig(replaceIniValues(rawConfig, section, key, nextVals));
  };

  const onRawChange = (raw: string) => {
    setRawConfig(raw);
    setRawIssues(detectRawIssues(raw));
    const parsed = parseIni(raw);
    setValues(normalizeValues(schema, parsed));
  };

  const onSaveConfig = async (restart: boolean) => {
    setErr("");
    setMsg("");
    if (!configLoaded) {
      setErr("Config values are not loaded yet. Refresh config before saving.");
      return;
    }
    setBusyConfig(true);
    try {
      await api.saveConfig(rawConfig, restart);
      setMsg(restart ? "Config saved and restart requested." : "Config saved.");
      await Promise.all([refreshConfig(), refreshStatus(), refreshExits(), refreshExitSetup(), refreshManagedExit(false)]);
    } catch (e) {
      setErr(`Config save failed: ${errMsg(e)}`);
    } finally {
      setBusyConfig(false);
    }
  };

  const onApplyRoleModeToConfig = async () => {
    const nextMode = roleMode;
    if (nextMode === savedRoleMode) {
      setMsg(`${nextMode} mode is already saved in config.`);
      return;
    }

    setErr("");
    setMsg("");

    const shouldStopRunning = running;
    if (shouldStopRunning) {
      const confirmed = window.confirm(
        `Lokinet is currently running. Switch to ${nextMode} mode and stop Lokinet so it can be started again with the new configuration?`,
      );
      if (!confirmed) return;
    }

    setBusyConfig(true);
    try {
      const response = await api.switchNodeMode(
          nextMode,
          false,
          false,
      );
      setSavedRoleMode(response.mode);
      setExitSetup(response.system ?? null);
      if (response.system) {
        setExitSetupInterface(
            response.system.active_interface || response.system.detected_interface || exitSetupInterface,
        );
      }

      const changed = response.changes?.length ? ` ${response.changes.join("; ")}` : "";
      const systemNeedsAttention =
          nextMode === "ExitNode" && response.system && !response.system.applied && response.system.notes.length > 0;
      setMsg(
          `Mode switched to ${nextMode}. Config saved.${response.config_generated ? " Default config generated first." : ""}${changed}`,
      );
      if (systemNeedsAttention) {
        setErr(response.system.notes.join(" "));
      }
      if (shouldStopRunning) {
        const stopResult = await api.stopLokinet();
        if (!stopResult.ok)
          throw new Error(stopResult.stop_error || "mode saved, but failed to stop lokinet");
        setMsg(
            `Mode switched to ${nextMode}. Config saved and Lokinet stopped. Press Start to run with the new mode.`,
        );
      }
      await Promise.all([refreshConfig(), refreshStatus(), refreshExits(), refreshExitSetup(), refreshManagedExit(false)]);
    } catch (e) {
      setErr(`Mode switch failed: ${errMsg(e)}`);
    } finally {
      setBusyConfig(false);
    }
  };

  const onApplyExitSetup = async () => {
    setErr("");
    setMsg("");
    setBusyExitSetup(true);
    try {
      const setup = await api.applyExitSetup(exitSetupInterface.trim() || undefined);
      setExitSetup(setup);
      setSavedRoleMode(setup.mode ?? savedRoleMode);
      setExitSetupInterface(setup.active_interface || setup.detected_interface || exitSetupInterface);
      if (setup.applied) setMsg("Linux exit forwarding and NAT are configured.");
      else if (setup.notes.length) setErr(setup.notes.join(" "));
      else setMsg("Exit setup request completed.");
      await Promise.all([refreshStatus(), refreshExits(), refreshExitSetup(), refreshManagedExit(false)]);
    } catch (e) {
      setErr(`Exit setup failed: ${errMsg(e)}`);
    } finally {
      setBusyExitSetup(false);
    }
  };

  const onManagedExitDraftChange = (field: keyof ManagedExitDraft, value: string) => {
    setManagedExitDirty(true);
    setManagedExitDraft((current) => ({
      ...current,
      [field]: value,
    }));
  };

  const persistManagedExitDraft = async () => {
    const priority = Number.parseInt(managedExitDraft.priority.trim(), 10);
    const response = await api.setManagedExit({
      dispatch_control_url: managedExitDraft.dispatch_control_url.trim(),
      traffic_server_url: managedExitDraft.traffic_server_url.trim(),
      node_id: managedExitDraft.node_id.trim(),
      name: managedExitDraft.name.trim(),
      region: managedExitDraft.region.trim().toUpperCase(),
      exit: managedExitDraft.exit.trim(),
      range: managedExitDraft.range.trim() || "0.0.0.0/0",
      priority: Number.isFinite(priority) ? priority : 100,
      node_pool_id: managedExitDraft.node_pool_id.trim() || null,
    });
    setManagedExit(response.managed_exit);
    setManagedExitDraft(buildManagedExitDraft(response.managed_exit));
    setManagedExitDirty(false);
    return response.managed_exit;
  };

  const onSaveManagedExit = async () => {
    setErr("");
    setMsg("");
    setBusyManagedExit(true);
    try {
      await persistManagedExitDraft();
      setMsg("Managed exit configuration saved.");
      await refreshManagedExit(false);
    } catch (e) {
      setErr(`Managed exit save failed: ${errMsg(e)}`);
    } finally {
      setBusyManagedExit(false);
    }
  };

  const onRegisterManagedExit = async () => {
    setErr("");
    setMsg("");
    setBusyManagedExit(true);
    try {
      await persistManagedExitDraft();
      const response = await api.registerManagedExit();
      setManagedExit(response.managed_exit);
      setManagedExitDraft(buildManagedExitDraft(response.managed_exit));
      setManagedExitDirty(false);
      setMsg("Exit node registered in dispatch_control. lokinet-webserver is now running managed-exit control locally.");
      await refreshManagedExit(false);
    } catch (e) {
      setErr(`Managed exit registration failed: ${errMsg(e)}`);
      await refreshManagedExit(true);
    } finally {
      setBusyManagedExit(false);
    }
  };

  const onUnregisterManagedExit = async () => {
    setErr("");
    setMsg("");
    setBusyManagedExit(true);
    try {
      const response = await api.unregisterManagedExit();
      setManagedExit(response.managed_exit);
      setManagedExitDraft(buildManagedExitDraft(response.managed_exit));
      setManagedExitDirty(false);
      setMsg("Exit node unregistered from dispatch_control.");
      await refreshManagedExit(false);
    } catch (e) {
      setErr(`Managed exit unregister failed: ${errMsg(e)}`);
      await refreshManagedExit(true);
    } finally {
      setBusyManagedExit(false);
    }
  };

  const onFillManagedExitIdentity = () => {
    if (!exitIdentity) {
      setErr("Local identity is unavailable. Start Lokinet first or wait for paths to build.");
      return;
    }
    setErr("");
    setMsg("");
    setManagedExitDirty(true);
    setManagedExitDraft((current) => ({
      ...current,
      node_id: exitIdentity,
      exit: exitIdentity,
    }));
    setMsg("Filled node_id and exit from the local identity.");
  };

  const onResetManagedExitDraft = () => {
    setManagedExitDraft(buildManagedExitDraft(managedExit));
    setManagedExitDirty(false);
  };

  const onSaveDispatchSubscription = async () => {
    setErr("");
    setMsg("");
    setBusyDispatchSubscription(true);
    try {
      const response = await api.setDispatchSubscription(subscriptionUrlDraft.trim());
      setDispatchSubscription(response.subscription);
      setSubscriptionUrlDraft(response.subscription.subscription_url ?? "");
      if (!response.changed) {
        setMsg("Subscription URL already matches the saved value.");
      } else if (response.pending_sync) {
        setMsg("Subscription URL saved. Run sync to replace the locally managed exit set.");
      } else {
        setMsg("Dispatch subscription saved.");
      }
      await Promise.all([refreshDispatchSubscription(), refreshExits(), refreshStatus()]);
    } catch (e) {
      setErr(`Dispatch subscription save failed: ${errMsg(e)}`);
    } finally {
      setBusyDispatchSubscription(false);
    }
  };

  const onSyncDispatchSubscription = async () => {
    setErr("");
    setMsg("");
    setBusyDispatchSubscription(true);
    try {
      const response = await api.syncDispatchSubscription();
      const candidateCount =
        typeof response.feed.candidate_count === "number" ? response.feed.candidate_count : response.feed.item_count;
      if (!response.applied) {
        setMsg(
          `Subscription feed synced. Found ${candidateCount} candidate exit(s), but Lokinet RPC is not connected yet, so routes are pending local apply.`,
        );
      } else if (candidateCount > response.feed.item_count) {
        setMsg(`Subscription synced. Activated ${response.feed.item_count} route(s) from ${candidateCount} candidate exits.`);
      } else {
        setMsg(`Subscription synced. Imported ${response.feed.item_count} managed exit route(s).`);
      }
      await Promise.all([refreshDispatchSubscription(), refreshExits(), refreshStatus()]);
    } catch (e) {
      setErr(`Dispatch sync failed: ${errMsg(e)}`);
      await refreshDispatchSubscription();
      await Promise.all([refreshExits(), refreshStatus()]);
    } finally {
      setBusyDispatchSubscription(false);
    }
  };

  const onSelectDispatchCandidate = async (range: string, exit: string) => {
    setErr("");
    setMsg("");
    setBusyDispatchSubscription(true);
    try {
      const response = await api.setDispatchSubscriptionSelection(range, "manual", exit);
      setDispatchSubscription(response.subscription);
      setMsg(`Exit selection saved for ${range}. ${exit} is now preferred on this device.`);
      await Promise.all([refreshExits(), refreshStatus()]);
    } catch (e) {
      setErr(`Dispatch exit selection failed: ${errMsg(e)}`);
    } finally {
      setBusyDispatchSubscription(false);
    }
  };

  const onResetDispatchSelection = async (range: string) => {
    setErr("");
    setMsg("");
    setBusyDispatchSubscription(true);
    try {
      const response = await api.setDispatchSubscriptionSelection(range, "auto");
      setDispatchSubscription(response.subscription);
      setMsg(`Automatic priority restored for ${range}.`);
      await Promise.all([refreshExits(), refreshStatus()]);
    } catch (e) {
      setErr(`Dispatch exit selection reset failed: ${errMsg(e)}`);
    } finally {
      setBusyDispatchSubscription(false);
    }
  };

  const runRpc = async (call: () => Promise<RpcEnvelope>, successPrefix: string) => {
    setErr("");
    setMsg("");
    setBusyRpc(true);
    try {
      const envelope = await call();
      const parsed = rpcErrorOrResult(envelope);
      setRpcOutput(parsed.message);
      if (parsed.ok) setMsg(successPrefix);
      else setErr(`${successPrefix}: ${parsed.message}`);
      if (parsed.ok) {
        await Promise.all([refreshStatus(), refreshExits()]);
      }
    } catch (e) {
      setErr(`RPC failed: ${errMsg(e)}`);
    } finally {
      setBusyRpc(false);
    }
  };

  const onRpcVersion = async () => runRpc(() => api.rpcVersion(), "Fetched version");

  const onRpcSummaryStatus = async () => runRpc(() => api.rpcSummaryStatus(), "Fetched summary status");

  const onRpcLogsControl = async () => {
    const endpoint = rpcLogsEndpoint.trim();
    if (!endpoint) {
      setErr("Logs control requires endpoint text.");
      return;
    }
    setErr("");
    setMsg("");
    setBusyRpc(true);
    try {
      const r = await api.rpcLogsControl(endpoint);
      setRpcOutput(prettyJson(r));
      setMsg("Sent logs control command");
    } catch (e) {
      setErr(`RPC logs control failed: ${errMsg(e)}`);
    } finally {
      setBusyRpc(false);
    }
  };

  const onRpcConfigApply = async () => {
    let overrideObj: Record<string, Record<string, string>> = {};
    try {
      const parsed = JSON.parse(rpcOverrideJson) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("override must be a JSON object");
      overrideObj = parsed as Record<string, Record<string, string>>;
    } catch (e) {
      setErr(`Invalid override JSON: ${errMsg(e)}`);
      return;
    }
    await runRpc(() => api.rpcConfig(overrideObj, rpcReload), "Applied runtime config override");
  };

  const onRpcDnsQuery = async () => {
    const qname = dnsQname.trim();
    if (!qname) {
      setErr("DNS query requires qname.");
      return;
    }
    const qtypeVal = dnsQtype.trim();
    const qtype = qtypeVal ? Number(qtypeVal) : undefined;
    if (qtypeVal && !Number.isFinite(qtype)) {
      setErr("qtype must be a number.");
      return;
    }
    await runRpc(() => api.rpcDnsQuery(qname, qtype, dnsEndpoint.trim() || "default"), "Executed DNS query");
  };

  const onRpcLookupSnode = async () => {
    const snode = snodeKey.trim();
    if (!snode) {
      setErr("lookup_snode requires a snode key.");
      return;
    }
    await runRpc(() => api.rpcLookupSnode(snode), "Executed snode lookup");
  };

  const onRpcEndpointKill = async () => {
    const targets = killTargets
      .split(/\r?\n|,/)
      .map((x) => x.trim())
      .filter((x) => x.length > 0);
    if (!targets.length) {
      setErr("Endpoint kill requires at least one target.");
      return;
    }
    await runRpc(() => api.rpcEndpointKill(targets, killEndpoint.trim() || "default"), "Sent endpoint kill");
  };

  const onRpcQuicConnectOpen = async () => {
    const host = quicConnectHost.trim();
    const port = Number(quicConnectPort);
    if (!host) {
      setErr("QUIC connect requires host.");
      return;
    }
    if (!Number.isFinite(port) || port <= 0 || port > 65535) {
      setErr("QUIC connect port must be between 1 and 65535.");
      return;
    }
    await runRpc(
        () =>
          api.rpcQuicConnect({
            endpoint: quicConnectEndpoint.trim() || "default",
            bind: quicConnectBind.trim() || "127.0.0.1:0",
            host,
            port,
          }),
        "Opened QUIC connection",
    );
  };

  const onRpcQuicConnectClose = async () => {
    const close = Number(quicConnectCloseId);
    if (!Number.isFinite(close) || close <= 0) {
      setErr("Close id must be a positive integer.");
      return;
    }
    await runRpc(
        () =>
          api.rpcQuicConnect({
            endpoint: quicConnectEndpoint.trim() || "default",
            close,
          }),
        "Closed QUIC connection",
    );
  };

  const onRpcQuicListenerOpen = async () => {
    const port = Number(quicListenerPort);
    if (!Number.isFinite(port) || port <= 0 || port > 65535) {
      setErr("Listener port must be between 1 and 65535.");
      return;
    }
    await runRpc(
        () =>
          api.rpcQuicListener({
            endpoint: quicListenerEndpoint.trim() || "default",
            host: quicListenerHost.trim() || "127.0.0.1",
            port,
            "srv-proto": quicListenerSrvProto.trim() || undefined,
          }),
        "Opened QUIC listener",
    );
  };

  const onRpcQuicListenerClose = async () => {
    const close = Number(quicListenerCloseId);
    if (!Number.isFinite(close) || close <= 0) {
      setErr("Listener close id must be a positive integer.");
      return;
    }
    await runRpc(
        () =>
          api.rpcQuicListener({
            endpoint: quicListenerEndpoint.trim() || "default",
            close,
          }),
        "Closed QUIC listener",
    );
  };

  const onAddExit = async () => {
    setErr("");
    setMsg("");
    setBusyExit(true);
    try {
      await api.addExit(exitAddr, exitToken, exitRange);
      setMsg("Exit route added.");
      setExitAddr("");
      setExitToken("");
      await refreshExits();
    } catch (e) {
      setErr(`Add exit failed: ${errMsg(e)}`);
    } finally {
      setBusyExit(false);
    }
  };

  const onDelExit = async (range: string) => {
    setErr("");
    setMsg("");
    setBusyExit(true);
    try {
      await api.delExit(range);
      setMsg("Exit route removed.");
      await refreshExits();
    } catch (e) {
      setErr(`Remove exit failed: ${errMsg(e)}`);
    } finally {
      setBusyExit(false);
    }
  };

  return (
    <BrowserRouter>
      <main className="webgui">
        <div className="ambient ambient-a" />
        <div className="ambient ambient-b" />

        <header className="topbar panel">
          <div className="brand">
            <p className="eyebrow">
              <span className="sparkle-word">
                <span className="sparkle-text">SAFERUN</span>
              </span>
              <span className="eyebrow-rest brand-product">SafeRunNet</span>
            </p>
            <h1>Private VPN</h1>
          </div>
          <nav className="mode-tabs" aria-label="Lokinet mode">
            <button
              type="button"
              className={roleMode === "Client" ? "active" : ""}
              onClick={() => setViewRoleMode("Client")}
            >
              Client
            </button>
            <button
              type="button"
              className={roleMode === "ExitNode" ? "active" : ""}
              onClick={() => setViewRoleMode("ExitNode")}
            >
              Exitnode
            </button>
          </nav>
          <div className="meta-right">
            <span className={`dot ${dotTone(dashboardState)}`} />
            <span>{roleMode === "ExitNode" ? "Exitnode mode" : "Client mode"}</span>
          </div>
        </header>

        <nav className="subnav panel" aria-label={`${roleMode} sections`}>
          {tabLinks.map((link) => (
            <NavLink key={link.label} to={link.to} end={link.end}>
              {link.label}
            </NavLink>
          ))}
        </nav>

        {(msg || err) && (
          <section className="toast-stack" aria-live="polite" aria-atomic="true">
            {err && (
              <NotificationToast
                key={`err:${err}`}
                tone="error"
                message={err}
                onClose={() => setErr("")}
              />
            )}
            {msg && (
              <NotificationToast
                key={`msg:${msg}`}
                tone="success"
                message={msg}
                autoDismissMs={4200}
                onClose={() => setMsg("")}
              />
            )}
          </section>
        )}

        <Routes>
          <Route
            path="/"
            element={
              <>
                <section className="panel dashboard dashboard-clean">
                  <div className="home-hero">
                    <button
                      className={`power-btn power-btn-main ${visualPowerTone(dashboardState, busyDaemon, running)} ${busyDaemon ? "is-busy" : ""}`}
                      onClick={onToggleDaemon}
                      disabled={busyDaemon || modeMismatch}
                      aria-label={modeMismatch ? "Apply mode in Config before starting Lokinet" : running ? "Stop Lokinet" : "Start Lokinet"}
                    >
                      <span className="power-symbol">⏻</span>
                      <span className="power-label">
                        {modeMismatch ? "Apply mode" : busyDaemon && !running ? "Starting" : running ? "Stop" : "Start"}
                      </span>
                    </button>
                    <div className="home-state">
                      <HomeStatusLine
                        state={dashboardState}
                        hasExitRoute={hasExitRoute}
                        activeExitName={primaryDispatchActiveItem ? dispatchItemLabel(primaryDispatchActiveItem) : ""}
                        roleMode={roleMode}
                        savedRoleMode={savedRoleMode}
                        managedExitActive={Boolean(managedExitRuntime?.active)}
                      />
                      <ConnectionStepper steps={roleMode === "ExitNode" ? exitnodeSteps : clientSteps} />
                    </div>
                  </div>
                </section>
                {roleMode === "Client" && (
                  <section className="panel subscription-summary selector-home">
                    <div className="address-head">
                      <h2>Exitnode Selector</h2>
                      <p>
                        Current:{" "}
                        <b>{primaryDispatchActiveItem ? dispatchItemLabel(primaryDispatchActiveItem) : "No exitnode selected"}</b>
                      </p>
                    </div>
                    <div className="selector-grid">
                      {dispatchRangeGroups.flatMap((group) =>
                        group.candidateItems.slice(0, 12).map((item, index) => {
                          const isActive = group.activeItem?.range === item.range && group.activeItem?.exit === item.exit;
                          const rtt = dispatchActiveRttIndex.get(item.exit);
                          return (
                            <button
                              type="button"
                              className={`selector-card ${isActive ? "active" : ""}`}
                              key={`${group.range}:${item.exit}:${item.token_id || item.name}`}
                              onClick={() => void onSelectDispatchCandidate(group.range, item.exit)}
                              disabled={busyDispatchSubscription || isActive}
                            >
                              <span className="selector-title">{dispatchItemLabel(item)}</span>
                              <span className="selector-meta">{item.region || "Lokinet"} / {item.range}</span>
                              <span className={`selector-latency ${rtt && rtt > 400 ? "warn" : ""}`}>
                                {typeof rtt === "number" ? rtt : typeof item.priority === "number" ? item.priority : index + 1}
                              </span>
                            </button>
                          );
                        }),
                      )}
                      {!dispatchRangeGroups.length && (
                        <p className="empty-hint">
                          No subscription exit pool is available yet. Open Subscription, save a URL, then sync.
                        </p>
                      )}
                      </div>
                  </section>
                )}
                {roleMode === "ExitNode" && (
                  <section className="panel exit-publish selector-home">
                    <div className="address-head">
                      <h2>Exitnode Status</h2>
                      <p>Registration and serving state for this node.</p>
                    </div>
                    <div className="status-grid dispatch-status-grid">
                      <div className={`chip ${managedExit?.configured ? "ok" : "off"}`}>Configured: {managedExit?.configured ? "Yes" : "No"}</div>
                      <div className={`chip ${managedExit?.registered ? "ok" : "off"}`}>Registered: {managedExit?.registered ? "Yes" : "No"}</div>
                      <div className={`chip ${managedExitRuntime?.active ? "ok" : "off"}`}>Serving: {managedExitRuntime?.active ? "Active" : "Idle"}</div>
                      <div className="chip neutral">Sessions: {managedExitRuntime?.last_session_count ?? 0}</div>
                    </div>
                    <AddressStrip
                      label="Identity"
                      value={exitIdentity}
                      hint="Stable while the configured keyfile stays the same."
                      actionLabel="Copy"
                      tone="identity"
                      onAction={() => void copyText("Identity", exitIdentity)}
                      disabled={!exitIdentity}
                    />
                    <AddressStrip
                      label="Exit Node"
                      value={exitNodeValue}
                      hint="Other clients can paste this directly into exit-node=..."
                      actionLabel="Copy"
                      tone="exit"
                      onAction={() => void copyText("exit-node value", exitNodeValue)}
                      disabled={!exitNodeValue}
                    />
                  </section>
                )}
              </>
            }
          />

          <Route
            path="/config"
            element={
              <section className="panel">
                <div className="section-head">
                  <div>
                    <h2>INI Configuration</h2>
                    <p>Config file: <code>{configPath}</code></p>
                    {draftRoleMode !== roleMode && <p>Unsaved raw config currently points to <b>{draftRoleMode}</b>.</p>}
                  </div>
                  <div className="toolbar">
                    <button onClick={() => setConfigTab("structured")} className={configTab === "structured" ? "active" : ""}>
                      Structured
                    </button>
                    <button onClick={() => setConfigTab("raw")} className={configTab === "raw" ? "active" : ""}>
                      Edit Raw INI
                    </button>
                    <button onClick={() => void refreshSchema(true)} disabled={busySchema}>
                      {busySchema ? "Refreshing..." : "Refresh Schema"}
                    </button>
                  </div>
                </div>

                <div className="mode-switch mode-switch-inline">
                  <p className="muted mode-label">Structured view</p>
                  <div className="mode-actions">
                    <button
                      className={roleMode === "Client" ? "active" : ""}
                      onClick={() => setViewRoleMode("Client")}
                    >
                      Client
                    </button>
                    <button
                      className={roleMode === "ExitNode" ? "active" : ""}
                      onClick={() => setViewRoleMode("ExitNode")}
                    >
                      ExitNode
                    </button>
                    <button
                      className="apply-mode-button"
                      onClick={() => void onApplyRoleModeToConfig()}
                      disabled={busyConfig || roleMode === savedRoleMode}
                    >
                      {busyConfig ? "Applying..." : "Apply mode to config"}
                    </button>
                  </div>
                  {roleMode !== savedRoleMode && (
                    <p className="mode-hint">
                      You are viewing {roleMode} settings. Saved config is still {savedRoleMode}.
                    </p>
                  )}
                </div>

                {configTab === "structured" ? (
                  <div className="config-sections">
                    {schemaLoaded && !configLoaded && (
                      <article className="section-card config-notice">
                        <h3>Schema loaded</h3>
                        <p className="empty-hint">
                          Current values are not loaded{configLoadError ? `: ${configLoadError}` : ""}. Defaults are shown until the config file is available.
                        </p>
                      </article>
                    )}
                    {!schemaLoaded && schemaLoadError && (
                      <article className="section-card config-notice warn-box">
                        <h3>Schema unavailable</h3>
                        <p>{schemaLoadError}</p>
                      </article>
                    )}
                    {effectiveSchema.sections.map((section) => (
                      <article className="section-card" key={section.name}>
                        <h3>[{section.name}]</h3>
                        {section.options.map((opt) => {
                          const rawValuesNow = parseIni(rawConfig).values[section.name]?.[opt.key] ?? [];
                          const valuesNow = values[section.name]?.[opt.key]?.length ? values[section.name]?.[opt.key] ?? [] : rawValuesNow;
                          const first = valuesNow[0] ?? opt.default ?? "";
                          const kind = optionInputType(opt);
                          return (
                            <label className="kv-row" key={`${section.name}.${opt.key}`}>
                              <span>{opt.key}</span>
                              <div className="value-cell">
                                {kind === "bool" && (
                                  <input
                                    type="checkbox"
                                    checked={first ? isTruthyIni(first) : isTruthyIni(opt.default)}
                                    onChange={(e) => onValueChange(section.name, opt, e.target.checked)}
                                  />
                                )}
                                {kind === "number" && (
                                  <input
                                    type="number"
                                    value={first}
                                    placeholder={opt.default}
                                    onChange={(e) => onValueChange(section.name, opt, e.target.value)}
                                  />
                                )}
                                {kind === "text" && (
                                  <input
                                    value={first}
                                    placeholder={opt.default}
                                    onChange={(e) => onValueChange(section.name, opt, e.target.value)}
                                  />
                                )}
                                {kind === "multi" && (
                                  <textarea
                                    rows={3}
                                    value={valuesNow.join("\n")}
                                    placeholder={opt.default}
                                    onChange={(e) => onMultiChange(section.name, opt.key, e.target.value)}
                                  />
                                )}
                                {!!opt.comments.length && <small>{opt.comments[0]}</small>}
                              </div>
                            </label>
                          );
                        })}
                      </article>
                    ))}
                    {!effectiveSchema.sections.length && (
                      <article className="section-card config-empty-state">
                        <h3>No structured config available for {roleMode}</h3>
                        <p className="empty-hint">
                          The schema endpoint returned no editable options and the current INI has no matching sections. Use Edit Raw INI or Refresh Schema.
                        </p>
                      </article>
                    )}
                  </div>
                ) : (
                  <div>
                    <textarea
                      className="raw-editor"
                      value={rawConfig}
                      onChange={(e) => onRawChange(e.target.value)}
                      spellCheck={false}
                    />
                    {rawIssues.length > 0 && (
                      <div className="warn-box">
                        {rawIssues.map((x) => (
                          <p key={x}>{x}</p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="actions">
                  <NavLink className="advanced-link" to="/diagnostics">Advanced Diagnostics</NavLink>
                  <button onClick={() => void onSaveConfig(false)} disabled={busyConfig || !configLoaded}>Save</button>
                  <button onClick={() => void onSaveConfig(true)} disabled={busyConfig || !configLoaded}>Save + Restart</button>
                </div>
              </section>
            }
          />

          <Route
            path="/exit"
            element={
              <section className="panel">
                <div className="section-head">
                  <div>
                    <h2>Exit Routing</h2>
                    <p>Mode: <b>{roleMode}</b></p>
                  </div>
                </div>
                {roleMode === "ExitNode" ? (
                  <>
                    <article className="section-card exit-setup-card">
                      <h3>Exit Node System Setup</h3>
                      <p className="empty-hint">
                        Linux ExitNode mode needs IPv4 forwarding and a MASQUERADE rule on the outbound interface.
                      </p>
                      <div className="status-grid system-grid">
                        <div className={`chip ${roleMode === "ExitNode" ? "warn" : "off"}`}>Role: {roleMode}</div>
                        <div className={`chip ${exitSetup?.is_root ? "ok" : "off"}`}>Root: {exitSetup?.is_root ? "Yes" : "No"}</div>
                        <div className={`chip ${exitSetup?.ipv4_forwarding_enabled ? "ok" : "off"}`}>
                          IPv4 forward: {exitSetup?.ipv4_forwarding_enabled ? "Enabled" : "Disabled"}
                        </div>
                        <div className={`chip ${exitSetup?.nat_rule_present ? "ok" : "off"}`}>
                          NAT: {exitSetup?.nat_rule_present ? "Present" : "Missing"}
                        </div>
                        <div className="chip neutral">Detected iface: {exitSetup?.detected_interface || "Unavailable"}</div>
                        <div className="chip neutral">Source CIDR: {exitSetup?.source_cidr || "Unavailable"}</div>
                      </div>
                      <div className="diag-form exit-setup-form">
                        <input
                          value={exitSetupInterface}
                          onChange={(e) => setExitSetupInterface(e.target.value)}
                          placeholder={exitSetup?.detected_interface || "outbound interface"}
                        />
                        <button onClick={() => void onApplyExitSetup()} disabled={busyExitSetup || !exitSetup?.supported}>
                          {busyExitSetup ? "Applying..." : "Apply Linux Exit Setup"}
                        </button>
                      </div>
                      <div className="system-facts">
                        <p><span className="muted">keyfile</span> <code>{exitSetup?.keyfile || "unset"}</code></p>
                        <p><span className="muted">ifaddr</span> <code>{exitSetup?.ifaddr || "unset"}</code></p>
                        <p><span className="muted">iptables</span> <code>{exitSetup?.iptables_path || "not found"}</code></p>
                      </div>
                      <div className="exit-publish">
                        <div className="exit-row">
                          <div>
                            <p><span className="muted">Local identity</span> <code>{exitIdentity || "unavailable"}</code></p>
                            <p className="empty-hint">
                              This address remains stable as long as the configured keyfile stays the same.
                            </p>
                          </div>
                          <button onClick={() => void copyText("Local identity", exitIdentity)} disabled={!exitIdentity}>
                            Copy Identity
                          </button>
                        </div>
                        <div className="exit-row">
                          <div>
                            <p><span className="muted">Client exit-node</span> <code>{exitNodeValue || "unavailable"}</code></p>
                            <p className="empty-hint">
                              Other clients can paste this directly into <code>exit-node=...</code>.
                            </p>
                          </div>
                          <button onClick={() => void copyText("Client exit-node value", exitNodeValue)} disabled={!exitNodeValue}>
                            Copy exit-node
                          </button>
                        </div>
                      </div>
                      {(exitSetup?.notes?.length ?? 0) > 0 && (
                        <div className="warn-box system-notes">
                          {exitSetup?.notes.map((note) => (
                            <p key={note}>{note}</p>
                          ))}
                        </div>
                      )}
                    </article>
                    <article className="section-card managed-exit-card">
                      <div className="section-head">
                        <div>
                          <h3>Managed Exit Registration</h3>
                          <p>
                            This is the local control surface for self-hosted exit nodes. <code>lokinet-webserver</code>
                            stores the node config, registers it into <code>dispatch_control</code>, and runs the
                            usage/policy/kick worker in-process against <code>traffic_server</code>.
                          </p>
                        </div>
                        <div className="toolbar managed-exit-actions">
                          <button onClick={() => void refreshManagedExit(false)} disabled={busyManagedExit}>
                            Reload
                          </button>
                          <button onClick={onFillManagedExitIdentity} disabled={busyManagedExit || !exitIdentity}>
                            Use Local Identity
                          </button>
                          <button onClick={onResetManagedExitDraft} disabled={busyManagedExit || !managedExitDirty}>
                            Reset Draft
                          </button>
                        </div>
                      </div>
                      <div className="status-grid dispatch-status-grid">
                        <div className={`chip ${managedExit?.configured ? "ok" : "off"}`}>
                          Configured: {managedExit?.configured ? "Yes" : "No"}
                        </div>
                        <div className={`chip ${managedExit?.registered ? "ok" : "off"}`}>
                          Registered: {managedExit?.registered ? "Yes" : "No"}
                        </div>
                        <div className={`chip ${managedExitRuntime?.exit_mode ? "warn" : "off"}`}>
                          Exit mode: {managedExitRuntime?.exit_mode ? "Enabled" : "Client mode"}
                        </div>
                        <div className={`chip ${managedExitRuntime?.active ? "ok" : "off"}`}>
                          Runtime: {managedExitRuntime?.active ? "Running" : "Idle"}
                        </div>
                        <div className={`chip ${managedExitDirty ? "warn" : "neutral"}`}>
                          Draft: {managedExitDirty ? "Unsaved" : "Saved"}
                        </div>
                        <div className="chip neutral">Sessions: {managedExitRuntime?.last_session_count ?? 0}</div>
                        <div className="chip neutral">Usage uploads: {managedExitRuntime?.last_usage_reports ?? 0}</div>
                        <div className="chip neutral">Policy pulls: {managedExitRuntime?.last_policy_count ?? 0}</div>
                        <div className="chip neutral">Kick acks: {managedExitRuntime?.last_kick_count ?? 0}</div>
                        <div className="chip neutral">Known subs: {managedExitRuntime?.known_subscriptions ?? 0}</div>
                        <div className="chip neutral">Binding cache: {managedExitRuntime?.cached_bindings ?? 0}</div>
                        <div className="chip neutral">
                          Counters / Enforcements: {managedExitRuntime?.tracked_counters ?? 0} / {managedExitRuntime?.tracked_enforcements ?? 0}
                        </div>
                      </div>
                      <div className="diag-grid managed-exit-grid">
                        <label className="diag-form">
                          <span className="muted">Dispatch Control URL</span>
                          <input
                            value={managedExitDraft.dispatch_control_url}
                            onChange={(e) => onManagedExitDraftChange("dispatch_control_url", e.target.value)}
                            placeholder="http://127.0.0.1:3000"
                            spellCheck={false}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Traffic Server URL</span>
                          <input
                            value={managedExitDraft.traffic_server_url}
                            onChange={(e) => onManagedExitDraftChange("traffic_server_url", e.target.value)}
                            placeholder="http://127.0.0.1:3001"
                            spellCheck={false}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Node ID</span>
                          <input
                            value={managedExitDraft.node_id}
                            onChange={(e) => onManagedExitDraftChange("node_id", e.target.value)}
                            placeholder={exitIdentity || "stable node identifier"}
                            spellCheck={false}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Name</span>
                          <input
                            value={managedExitDraft.name}
                            onChange={(e) => onManagedExitDraftChange("name", e.target.value)}
                            placeholder="Singapore Exit 01"
                            spellCheck={false}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Region</span>
                          <input
                            value={managedExitDraft.region}
                            onChange={(e) => onManagedExitDraftChange("region", e.target.value.toUpperCase())}
                            placeholder="SG"
                            spellCheck={false}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Exit Address</span>
                          <input
                            value={managedExitDraft.exit}
                            onChange={(e) => onManagedExitDraftChange("exit", e.target.value)}
                            placeholder={exitIdentity || "lokinet exit address"}
                            spellCheck={false}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Range</span>
                          <input
                            value={managedExitDraft.range}
                            onChange={(e) => onManagedExitDraftChange("range", e.target.value)}
                            placeholder="0.0.0.0/0"
                            spellCheck={false}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Priority</span>
                          <input
                            type="number"
                            value={managedExitDraft.priority}
                            onChange={(e) => onManagedExitDraftChange("priority", e.target.value)}
                            min={0}
                          />
                        </label>
                        <label className="diag-form">
                          <span className="muted">Node Pool ID</span>
                          <input
                            value={managedExitDraft.node_pool_id}
                            onChange={(e) => onManagedExitDraftChange("node_pool_id", e.target.value)}
                            placeholder="default or leave empty"
                            spellCheck={false}
                          />
                        </label>
                      </div>
                      <div className="toolbar managed-exit-actions">
                        <button onClick={() => void onSaveManagedExit()} disabled={busyManagedExit}>
                          {busyManagedExit ? "Working..." : "Save Config"}
                        </button>
                        <button onClick={() => void onRegisterManagedExit()} disabled={busyManagedExit}>
                          {busyManagedExit ? "Working..." : "Register Node"}
                        </button>
                        <button onClick={() => void onUnregisterManagedExit()} disabled={busyManagedExit || !managedExit?.registered}>
                          {busyManagedExit ? "Working..." : "Unregister Node"}
                        </button>
                      </div>
                      <div className="system-facts">
                        <p><span className="muted">state file</span> <code>{managedExit?.path || "unavailable"}</code></p>
                        <p><span className="muted">saved dispatch_control</span> <code>{managedExit?.dispatch_control_url || managedExit?.dispatch_api_url || "unset"}</code></p>
                        <p><span className="muted">saved traffic_server</span> <code>{managedExit?.traffic_server_url || "unset"}</code></p>
                        <p><span className="muted">last registration</span> <code>{formatTimestamp(managedExit?.last_registration_at)}</code></p>
                        <p><span className="muted">last heartbeat</span> <code>{formatTimestamp(managedExitRuntime?.last_heartbeat_at)}</code></p>
                        <p><span className="muted">last usage upload</span> <code>{formatTimestamp(managedExitRuntime?.last_usage_upload_at)}</code></p>
                        <p><span className="muted">last policy sync</span> <code>{formatTimestamp(managedExitRuntime?.last_policy_sync_at)}</code></p>
                        <p><span className="muted">last kick sync</span> <code>{formatTimestamp(managedExitRuntime?.last_kick_sync_at)}</code></p>
                      </div>
                      {(managedExit?.last_registration_error || managedExitRuntime?.last_error) && (
                        <div className="warn-box">
                          {managedExit?.last_registration_error && <p>{managedExit.last_registration_error}</p>}
                          {managedExitRuntime?.last_error && <p>{managedExitRuntime.last_error}</p>}
                        </div>
                      )}
                    </article>
                  </>
                ) : (
                  <>
                    <article className="section-card dispatch-subscription-card">
                      <div className="dispatch-subscription-head">
                        <div className="dispatch-heading-cluster">
                          <h3>Dispatch Subscription</h3>
                          <InfoHint
                            label="About dispatch subscription"
                            content="Paste the subscription URL from dispatch. Save URL stores it locally, Sync Now pulls the latest feed and applies available exits into this Lokinet client, and Reload only refreshes the local saved state."
                          />
                        </div>
                        <p className="dispatch-subscription-subtitle">
                          Save the URL first, then use Sync Now to pull exits into this client.
                        </p>
                      </div>
                      <div className="dispatch-form-grid">
                        <div className="dispatch-input-shell">
                          <input
                            value={subscriptionUrlDraft}
                            onChange={(e) => setSubscriptionUrlDraft(e.target.value)}
                            placeholder="Paste subscription_url here. Save an empty value to clear managed exits."
                            spellCheck={false}
                          />
                        </div>
                        <div className="dispatch-form-actions">
                          <button onClick={() => void onSaveDispatchSubscription()} disabled={busyDispatchSubscription}>
                            Save URL
                          </button>
                          <button
                            className="button-primary"
                            onClick={() => void onSyncDispatchSubscription()}
                            disabled={busyDispatchSubscription || !dispatchSubscription?.configured}
                          >
                            {busyDispatchSubscription ? "Working..." : "Sync Now"}
                          </button>
                          <button
                            onClick={() => void copyText("Saved subscription URL", dispatchSubscription?.subscription_url ?? "")}
                            disabled={!dispatchSubscription?.subscription_url}
                          >
                            Copy Saved URL
                          </button>
                          <button
                            className="button-quiet"
                            onClick={() => void refreshDispatchSubscription()}
                            disabled={busyDispatchSubscription}
                          >
                            Reload
                          </button>
                        </div>
                      </div>
                      <div className="status-grid dispatch-status-grid">
                        <div className={`chip ${dispatchSubscription?.configured ? "ok" : "off"}`}>
                          Configured: {dispatchSubscription?.configured ? "Yes" : "No"}
                        </div>
                        <div className={`chip ${dispatchFeedTone(dispatchSubscription?.feed_status)}`}>
                          Feed: {dispatchSubscription?.feed_status ?? "Not synced"}
                        </div>
                        <div className={`chip ${dispatchApplyTone(dispatchSubscription?.apply_status)}`}>
                          Apply: {dispatchApplyLabel(dispatchSubscription?.apply_status)}
                        </div>
                        <div className={`chip ${dispatchCandidateItems.length ? "ok" : "off"}`}>
                          Candidate exits: {dispatchCandidateItems.length}
                        </div>
                        <div className={`chip ${dispatchQuotaTone(dispatchSubscription?.feed_status, dispatchQuotaRemainingBytes, dispatchQuotaTotalBytes)}`}>
                          Remaining quota: {formatByteCount(dispatchQuotaRemainingBytes)}
                        </div>
                        <div className="chip neutral">
                          Last sync: {formatTimestamp(dispatchSubscription?.last_sync_at)}
                        </div>
                      </div>
                      <details className="dispatch-details">
                        <summary>
                          <span>Subscription details</span>
                          <span className="dispatch-details-summary">
                            <span className="chip neutral">Version {dispatchSubscription?.last_feed_version ?? "N/A"}</span>
                            <span className={`chip ${dispatchManualSelectionCount ? "warn" : "neutral"}`}>
                              Manual picks {dispatchManualSelectionCount}
                            </span>
                            <span className={`chip ${dispatchSubscription?.expires_at ? "neutral" : "off"}`}>
                              Expires {formatTimestamp(dispatchSubscription?.expires_at)}
                            </span>
                          </span>
                        </summary>
                        <div className="dispatch-details-grid">
                          <div className="dispatch-detail-row">
                            <span className="dispatch-detail-label">state file</span>
                            <code className="dispatch-detail-value">{dispatchSubscription?.path || "unavailable"}</code>
                          </div>
                          <div className="dispatch-detail-row">
                            <span className="dispatch-detail-label">saved url</span>
                            <code className="dispatch-detail-value">{dispatchSubscription?.subscription_url || "not configured"}</code>
                          </div>
                          <div className="dispatch-detail-row">
                            <span className="dispatch-detail-label">subscription id</span>
                            <code className="dispatch-detail-value">{dispatchSubscription?.subscription_id || "unknown"}</code>
                          </div>
                          <div className="dispatch-detail-row">
                            <span className="dispatch-detail-label">wallet</span>
                            <code className="dispatch-detail-value">{dispatchSubscription?.wallet_address || "unknown"}</code>
                          </div>
                          <div className="dispatch-detail-row">
                            <span className="dispatch-detail-label">feed generated</span>
                            <code className="dispatch-detail-value">{formatTimestamp(dispatchSubscription?.generated_at)}</code>
                          </div>
                          <div className="dispatch-detail-row">
                            <span className="dispatch-detail-label">quota bytes</span>
                            <code className="dispatch-detail-value">
                              {dispatchQuota
                                ? `${dispatchQuotaUsedBytes ?? "?"} used / ${dispatchQuotaTotalBytes ?? "?"} total / ${dispatchQuotaRemainingBytes ?? "?"} remaining`
                                : "unavailable"}
                            </code>
                          </div>
                        </div>
                        <div className="dispatch-details-note">
                          <span className="empty-hint">Manual picks stay on this device.</span>
                          <InfoHint
                            label="About manual picks"
                            content="If you pin a preferred exit for a range, lokinet-webserver remembers that choice locally. If the candidate disappears on a later sync, the client falls back to automatic priority for that range."
                          />
                        </div>
                      </details>
                      {dispatchSubscription?.last_error && (
                        <div className="warn-box">
                          <p>{dispatchSubscription.last_error}</p>
                        </div>
                      )}
                      {dispatchSubscription?.last_apply_error && (
                        <div className="warn-box">
                          <p>{dispatchSubscription.last_apply_error}</p>
                        </div>
                      )}
                      <div className="dispatch-section-block">
                        <div className="section-head compact">
                          <div className="dispatch-section-headline">
                            <h3>Current Active Exits</h3>
                            <InfoHint
                              label="About current active exits"
                              content="These exits are currently mapped into Lokinet after the latest subscription sync or your local selection."
                            />
                          </div>
                        </div>
                    <div className="dispatch-active-grid">
                      {dispatchActiveItems.map((item) => (
                        <article
                          className="dispatch-managed-item dispatch-managed-item-active"
                          key={`${item.range}:${item.exit}:${item.token_id || item.name}`}
                        >
                          <div className="dispatch-managed-header">
                            <strong>{dispatchItemLabel(item)}</strong>
                            <div className="dispatch-chip-row">
                              <span className="chip ok">Active</span>
                              <span className="chip neutral">{item.region || "region unknown"}</span>
                            </div>
                          </div>
                          <p><span className="muted">range</span> <code>{item.range}</code></p>
                          <p><span className="muted">exit</span> <code>{item.exit}</code></p>
                          <p><span className="muted">token id</span> <code>{item.token_id || "hidden"}</code></p>
                          <p>
                            <span className="muted">client -&gt; exit RTT</span>{" "}
                            <code>
                              {typeof dispatchActiveRttIndex.get(item.exit) === "number"
                                ? `${dispatchActiveRttIndex.get(item.exit)} ms`
                                : "not observed yet"}
                            </code>
                          </p>
                        </article>
                      ))}
                      {!dispatchActiveItems.length && (
                        <p className="empty-hint">
                          No managed subscription exits are currently active. Save a URL, then run sync.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="dispatch-section-block">
                    <div className="section-head compact">
                      <div className="dispatch-section-headline">
                        <h3>Candidate Exit Pool</h3>
                        <InfoHint
                          label="About candidate exit pool"
                          content="Subscription exits are grouped by range. You can pin one candidate locally for this device or leave that range on automatic priority."
                        />
                      </div>
                    </div>
                    <p className="dispatch-section-note">
                      Selection happens here. After <code>Sync Now</code>, click <code>Use On This Device</code> on the candidate you want for that range.
                    </p>
                    <div className="dispatch-candidate-toolbar">
                      <input
                        value={dispatchCandidateFilter}
                        onChange={(e) => setDispatchCandidateFilter(e.target.value)}
                        placeholder="Search by name, region, exit, token id, or range"
                      />
                      <div className="dispatch-chip-row">
                        <span className="chip neutral">Range groups: {dispatchRangeGroups.length}</span>
                        <span className="chip neutral">Visible candidates: {dispatchRangeGroups.reduce((sum, group) => sum + group.candidateItems.length, 0)}</span>
                      </div>
                    </div>
                    <div className="dispatch-range-groups">
                      {dispatchRangeGroups.map((group) => (
                        <section className="dispatch-range-group" key={group.range}>
                          <div className="dispatch-range-head">
                            <div>
                              <strong>{group.range}</strong>
                              <p className="empty-hint">
                                Current active exit: <code>{group.activeItem?.exit || "none"}</code>
                              </p>
                            </div>
                            <div className="dispatch-range-actions">
                              <span className={`chip ${group.selectionMode === "manual" ? "warn" : "neutral"}`}>
                                {group.selectionMode === "manual" ? "Pinned locally" : "Auto priority"}
                              </span>
                              <span className="chip neutral">Candidates: {group.candidateItems.length}</span>
                              <button
                                onClick={() => void onResetDispatchSelection(group.range)}
                                disabled={busyDispatchSubscription || group.selectionMode !== "manual"}
                              >
                                Use Auto
                              </button>
                            </div>
                          </div>
                          <div className="dispatch-candidate-grid">
                            {group.candidateItems.map((item, index) => {
                              const isActive =
                                group.activeItem?.range === item.range && group.activeItem?.exit === item.exit;
                              const isPreferred = group.selectionMode === "manual" && group.preferredExit === item.exit;
                              const isAutoChoice = group.selectionMode === "auto" && index === 0;
                              return (
                                <article
                                  className={`dispatch-managed-item dispatch-candidate-card ${isActive ? "active" : ""}`}
                                  key={`${group.range}:${item.exit}:${item.token_id || item.name}`}
                                >
                                  <div className="dispatch-managed-header">
                                    <strong>{dispatchItemLabel(item)}</strong>
                                    <div className="dispatch-chip-row">
                                      {isActive && <span className="chip ok">Active</span>}
                                      {isPreferred && <span className="chip warn">Remembered</span>}
                                      {isAutoChoice && <span className="chip neutral">Auto #1</span>}
                                      <span className="chip neutral">{item.region || "region unknown"}</span>
                                    </div>
                                  </div>
                                  <p><span className="muted">exit</span> <code>{item.exit}</code></p>
                                  <p><span className="muted">token id</span> <code>{item.token_id || "hidden"}</code></p>
                                  <p><span className="muted">priority</span> <code>{typeof item.priority === "number" ? item.priority : "auto"}</code></p>
                                  <div className="dispatch-candidate-actions">
                                    <button
                                      onClick={() => void onSelectDispatchCandidate(group.range, item.exit)}
                                      disabled={busyDispatchSubscription || isActive}
                                    >
                                      {isActive ? "Active Now" : "Use On This Device"}
                                    </button>
                                  </div>
                                </article>
                              );
                            })}
                          </div>
                        </section>
                      ))}
                      {!dispatchRangeGroups.length && (
                        <p className="empty-hint">
                          {dispatchCandidateFilter.trim()
                            ? "No candidate exits match the current search."
                            : "No candidate exit pool is available yet. Save a URL, then run sync."}
                        </p>
                      )}
                    </div>
                  </div>
                    </article>
                    <details className="manual-exit-details">
                      <summary>Manual exit mapping</summary>
                      <p className="empty-hint">
                        Advanced client override for manually adding a remote exit provider.
                      </p>
                      <div className="add-row add-row-3">
                        <input placeholder="exit loki address" value={exitAddr} onChange={(e) => setExitAddr(e.target.value)} />
                        <input
                          type="password"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="auth token (hidden, optional)"
                          value={exitToken}
                          onChange={(e) => setExitToken(e.target.value)}
                        />
                        <input placeholder="range" value={exitRange} onChange={(e) => setExitRange(e.target.value)} />
                        <button onClick={() => void onAddExit()} disabled={busyExit || !exitAddr.trim()}>Add Exit</button>
                      </div>
                      <div className="exit-list">
                        {Object.entries(exitMap).map(([range, exit]) => (
                          <div className="exit-row" key={range}>
                            <div>
                              <p><span className="muted">range</span> <code>{range}</code></p>
                              <p><span className="muted">exit</span> <code>{exit}</code></p>
                            </div>
                            <button onClick={() => void onDelExit(range)} disabled={busyExit}>Remove</button>
                          </div>
                        ))}
                        {Object.keys(exitMap).length === 0 && <p className="empty-hint">No active exit mapping.</p>}
                      </div>
                    </details>
                  </>
                )}
              </section>
            }
          />

          <Route
            path="/logs"
            element={
              <section className="panel logs-panel">
                <div className="section-head">
                  <div>
                    <h2>Live Logs</h2>
                    <p>Tail stream from the managed lokinet process.</p>
                  </div>
                  <label className="toggle-inline">
                    <input type="checkbox" checked={followLogs} onChange={(e) => setFollowLogs(e.target.checked)} />
                    Follow tail
                  </label>
                </div>
                <div ref={logsRef} className="logs-box log-stream">
                  {logs.map((line, index) => {
                    const parsed = parseLogLine(line);
                    return (
                      <article key={`${index}-${line.slice(0, 32)}`} className={`log-row tone-${parsed.tone}`}>
                        <div className="log-meta">
                          {parsed.stamp && <span className="log-stamp">{parsed.stamp}</span>}
                          {parsed.uptime && <span className="log-uptime">{parsed.uptime}</span>}
                          {parsed.level && <span className={`log-level level-${parsed.tone}`}>{parsed.level}</span>}
                          {parsed.scope && <span className="log-scope">{parsed.scope}</span>}
                          {parsed.source && <span className="log-source">{parsed.source}</span>}
                        </div>
                        <div className="log-message">{parsed.message || line}</div>
                      </article>
                    );
                  })}
                  {logs.length === 0 && <div className="log-empty">No log lines yet.</div>}
                </div>
              </section>
            }
          />

          <Route
            path="/diagnostics"
            element={
              <section className="panel">
                <div className="section-head">
                  <div>
                    <h2>RPC Diagnostics</h2>
                    <p>Direct controls for Lokinet RPC runtime capabilities.</p>
                  </div>
                </div>
                <div className="diag-grid">
                  <article className="section-card">
                    <h3>Version / Summary</h3>
                    <div className="toolbar">
                      <button onClick={() => void onRpcVersion()} disabled={busyRpc}>Get Version</button>
                      <button onClick={() => void onRpcSummaryStatus()} disabled={busyRpc}>Get Summary</button>
                    </div>
                  </article>

                  <article className="section-card">
                    <h3>RPC Logs Control</h3>
                    <div className="diag-form">
                      <input
                        value={rpcLogsEndpoint}
                        onChange={(e) => setRpcLogsEndpoint(e.target.value)}
                        placeholder='endpoint text (e.g. "unsubscribe")'
                      />
                      <button onClick={() => void onRpcLogsControl()} disabled={busyRpc}>Send Logs Command</button>
                    </div>
                  </article>

                  <article className="section-card">
                    <h3>Runtime Config Override</h3>
                    <div className="diag-form">
                      <textarea
                        rows={6}
                        value={rpcOverrideJson}
                        onChange={(e) => setRpcOverrideJson(e.target.value)}
                        spellCheck={false}
                      />
                      <label className="toggle-inline">
                        <input type="checkbox" checked={rpcReload} onChange={(e) => setRpcReload(e.target.checked)} />
                        reload after override
                      </label>
                      <button onClick={() => void onRpcConfigApply()} disabled={busyRpc}>Apply Override</button>
                    </div>
                  </article>

                  <article className="section-card">
                    <h3>DNS Query</h3>
                    <div className="diag-form">
                      <input value={dnsEndpoint} onChange={(e) => setDnsEndpoint(e.target.value)} placeholder="endpoint" />
                      <input value={dnsQname} onChange={(e) => setDnsQname(e.target.value)} placeholder="qname" />
                      <input value={dnsQtype} onChange={(e) => setDnsQtype(e.target.value)} placeholder="qtype (number)" />
                      <button onClick={() => void onRpcDnsQuery()} disabled={busyRpc}>Run DNS Query</button>
                    </div>
                  </article>

                  <article className="section-card">
                    <h3>Lookup Snode</h3>
                    <div className="diag-form">
                      <input value={snodeKey} onChange={(e) => setSnodeKey(e.target.value)} placeholder="snode pubkey" />
                      <button onClick={() => void onRpcLookupSnode()} disabled={busyRpc}>Lookup</button>
                    </div>
                  </article>

                  <article className="section-card">
                    <h3>Endpoint Flow Kill</h3>
                    <div className="diag-form">
                      <input value={killEndpoint} onChange={(e) => setKillEndpoint(e.target.value)} placeholder="endpoint" />
                      <textarea
                        rows={4}
                        value={killTargets}
                        onChange={(e) => setKillTargets(e.target.value)}
                        placeholder="target addresses (one per line or comma-separated)"
                      />
                      <button onClick={() => void onRpcEndpointKill()} disabled={busyRpc}>Kill Flows</button>
                    </div>
                  </article>

                  <article className="section-card">
                    <h3>QUIC Connect</h3>
                    <div className="diag-form">
                      <input
                        value={quicConnectEndpoint}
                        onChange={(e) => setQuicConnectEndpoint(e.target.value)}
                        placeholder="endpoint"
                      />
                      <input value={quicConnectBind} onChange={(e) => setQuicConnectBind(e.target.value)} placeholder="bind" />
                      <input value={quicConnectHost} onChange={(e) => setQuicConnectHost(e.target.value)} placeholder="host" />
                      <input value={quicConnectPort} onChange={(e) => setQuicConnectPort(e.target.value)} placeholder="port" />
                      <div className="toolbar">
                        <button onClick={() => void onRpcQuicConnectOpen()} disabled={busyRpc}>Open</button>
                        <input
                          value={quicConnectCloseId}
                          onChange={(e) => setQuicConnectCloseId(e.target.value)}
                          placeholder="close id"
                        />
                        <button onClick={() => void onRpcQuicConnectClose()} disabled={busyRpc}>Close</button>
                      </div>
                    </div>
                  </article>

                  <article className="section-card">
                    <h3>QUIC Listener</h3>
                    <div className="diag-form">
                      <input
                        value={quicListenerEndpoint}
                        onChange={(e) => setQuicListenerEndpoint(e.target.value)}
                        placeholder="endpoint"
                      />
                      <input
                        value={quicListenerHost}
                        onChange={(e) => setQuicListenerHost(e.target.value)}
                        placeholder="host"
                      />
                      <input
                        value={quicListenerPort}
                        onChange={(e) => setQuicListenerPort(e.target.value)}
                        placeholder="port"
                      />
                      <input
                        value={quicListenerSrvProto}
                        onChange={(e) => setQuicListenerSrvProto(e.target.value)}
                        placeholder="srv-proto (optional)"
                      />
                      <div className="toolbar">
                        <button onClick={() => void onRpcQuicListenerOpen()} disabled={busyRpc}>Open</button>
                        <input
                          value={quicListenerCloseId}
                          onChange={(e) => setQuicListenerCloseId(e.target.value)}
                          placeholder="close id"
                        />
                        <button onClick={() => void onRpcQuicListenerClose()} disabled={busyRpc}>Close</button>
                      </div>
                    </div>
                  </article>
                </div>
                <pre className="logs-box rpc-box">{rpcOutput || "RPC output will appear here."}</pre>
              </section>
            }
          />
        </Routes>
        <footer className="safe-footer">Powered by SafeRun</footer>
      </main>
    </BrowserRouter>
  );
}
