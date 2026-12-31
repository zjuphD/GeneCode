// Standalone DeepSeek Harness client module. No dependency on a signed app bundle.
window.__ModuleLoader__.load({
  id: "@genecode/dsh-panel",
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require("react");
    const id = "@genecode/dsh-panel";
    const source = "genecode-quote";
    let language = /^zh(?:-|$)/i.test(navigator.language) ? "zh" : "en";
    const tr = (zh, en) => language === "zh" ? zh : en;
    function applyLanguage(data) {
      const next = data?.preference === "system" ? data.system || navigator.language : data?.preference;
      if (next) language = /^zh(?:-|$)/i.test(next) ? "zh" : "en";
    }

    async function request(action, payload = {}) {
      const response = await fetch("/api/genecode/panel", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-GeneCode-Panel": "1" },
        body: JSON.stringify({ action, ...payload }),
      });
      if (!response.ok) throw new Error(tr("无法连接 GeneCode，请重新打开右栏。", "GeneCode is offline. Reopen the right panel."));
      return action === "bundle" ? response.text() : response.json();
    }

    function quoteText(key) {
      if (!/^ref-[a-f0-9]{32}$/.test(key)) throw new Error(tr("引用标识无效，请重新引用。", "Invalid reference. Attach the selection again."));
      return tr("[GeneCode 引用选区]", "[GeneCode selection]") + " genecode_read_state(reference_id='" + key + "')";
    }

    function apply(ctx) {
      const sessions = ctx.get("sessions");
      const foreground = key => !!sessions?.list.getSnapshot().byId[key]?.retainedBy?.mainView;
      let inputs;
      ctx.inject(["inputTriggers", "uiSession"], scope => {
        inputs = scope;
        scope.effect(() => () => { if (inputs === scope) inputs = undefined; });
        scope.effect(() => scope.inputTriggers.registerSource({
          name: source, trigger: "@", order: 100, candidates: async () => [],
          codec: { clipboardText: quoteText, serialize: async key => quoteText(key) }
        }));
      });

      function attach(sessionId, reference) {
        if (!inputs || !foreground(sessionId)) return false;
        const binding = sessions.binding(sessionId);
        if (!binding) return false;
        const snapshot = inputs.uiSession.bindingSource({ binding, sessionId }).getSnapshot();
        const cursor = snapshot.props.inputActions?.captureInsertion?.();
        if (!cursor) return false;
        const ref = reference.referenceId;
        const label = "GeneCode · " + reference.length + " bp";
        const placed = binding.ctx.bail(binding.ctx, "slash/input-insert-reference", {
          reference: { label, source, ref, appearance: "file", clipboardText: quoteText(ref) },
          span: { ...cursor, start: cursor.end },
        });
        if (placed === true) binding.ctx.get("conversation")?.input.for(binding.ctx).focus();
        return placed === true;
      }

      const open = () => ctx.sidebarRight.openTab("genecode", { revealIfOpened: true });
      const handled = new Map();
      function Header({ sessionId }) {
        useEffect(() => {
          if (!sessionId) return;
          let active = true, timer;
          async function check() {
            try {
              if (!document.hidden && foreground(sessionId)) {
                const { id: intent } = await request("intent", { sessionId });
                if (active && foreground(sessionId) && intent && handled.get(sessionId) !== intent) {
                  handled.set(sessionId, intent);
                  if (handled.size > 100) handled.delete(handled.keys().next().value);
                  open();
                }
              }
            } catch { /* A reconnect shouldn't steal focus from the draft. */ }
            if (active) timer = setTimeout(check, 1500);
          }
          check();
          return () => { active = false; clearTimeout(timer); };
        }, [sessionId]);
        return h("button", {
          type: "button", title: tr("在右侧打开 GeneCode", "Open GeneCode in the right panel"), onClick: open,
          style: { display: "inline-flex", alignItems: "center", gap: 5, borderRadius: 6, padding: "4px 8px",
                   fontSize: 13, fontWeight: 500, cursor: "pointer", color: "inherit" },
        }, h("svg", { width: 15, height: 15, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true },
          h("circle", { cx: 8, cy: 8, r: 6, stroke: "currentColor", opacity: 0.4 }),
          h("path", { d: "M2 8a6 6 0 0 1 8-5.657 M14 8a6 6 0 0 1-8 5.657", stroke: "currentColor", strokeWidth: 2.5 })
        ), "GeneCode");
      }

      function Panel({ sessionId, useTabInfo }) {
        const { tab } = useTabInfo();
        const frame = useRef(null);
        const visible = useRef(false);
        visible.current = tab.visible;
        const [failure, setFailure] = useState(false);
        const [reload, setReload] = useState(0);

        useEffect(() => {
          let active = true;
          const element = frame.current;
          const send = packet => {
            if (active) element.contentWindow?.postMessage({ jsonrpc: "2.0", ...packet }, "*");
          };
          async function message(event) {
            if (event.source !== element.contentWindow || event.origin !== "null") return;
            const packet = event.data;
            if (packet?.jsonrpc !== "2.0") return;
            const { id, method, params } = packet;
            if (method === "ui/initialize") {
              const dark = document.documentElement.classList.contains("dark") ||
                document.documentElement.dataset.theme === "dark";
              send({ id, result: {
                protocolVersion: params.protocolVersion, hostInfo: { name: "genecode-companion", version: "0.3.1" },
                hostCapabilities: { serverTools: {} },
                hostContext: { displayMode: "inline", platform: "web", theme: dark ? "dark" : "light" },
              } });
            }
            const boot = method === "ui/notifications/initialized";
            if (!boot && method !== "tools/call") return;
            try {
              const name = boot ? "app_get_document" : params.name;
              // A mounted but hidden tab must not acknowledge a view request for the foreground tab.
              if (name === "app_poll_updates" && !visible.current) {
                send({ id, result: { content: [], structuredContent: { ok: true, changed: false } } });
                return;
              }
              const result = await request("call", { name, arguments: boot ? {} : params.arguments });
              if (!active) return;
              if (name === "app_language" && !result.isError) applyLanguage(result.structuredContent);
              if (name === "app_pin_selection" && !result.isError && visible.current) {
                const data = result.structuredContent;
                try { data.inDraft = attach(sessionId, data.reference); }
                catch { data.inDraft = false; }
              }
              send(boot ? { method: "ui/notifications/tool-result", params: result } : { id, result });
            } catch (error) {
              if (boot && active) setFailure(true);
              else send({ id, error: { code: -32000, message: error.message } });
            }
          }
          window.addEventListener("message", message);
          request("bundle").then(html => { if (active) element.srcdoc = html; })
            .catch(() => { if (active) setFailure(true); });
          return () => { active = false; window.removeEventListener("message", message); };
        }, [sessionId, reload]);
        if (failure) return h("button", {
          onClick: () => { setFailure(false); setReload(n => n + 1); }
        }, tr("GeneCode 连接中断，点击重试", "GeneCode disconnected. Click to retry."));
        return h("iframe", {
          ref: frame, title: "GeneCode", sandbox: "allow-scripts allow-forms allow-downloads",
          style: { display: "block", width: "100%", height: "100%", flex: 1, minWidth: 0, minHeight: 0, border: 0 }
        });
      }

      ctx.effect(() => ctx.sidebarRightTabs.register({
        id, kind: "genecode", priority: "extension", title: () => "GeneCode", keepMounted: true,
        guide: [{ id: "editor", order: 25, title: () => "GeneCode", description: () => tr("打开序列编辑器", "Open the sequence editor") }]
      }));
      const register = (name, options, component) => ctx.effect(() => ctx.slots.inject(name, () =>
        ctx.slots.register({ name, ...options, inject: sessionId => ({ sessionId }) }, component)));
      register("sidebar.right.pane.tab", { key: id }, Panel);
      register("conversation.session.header.utilities", { id: "genecode-open", order: 25 }, Header);
    }
    return { inject: ["slots", "sidebarRightTabs", "sidebarRight"], apply };
  }
});
