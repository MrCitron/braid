import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import GitLabAppHelp from "./GitLabAppHelp";
import { LANGUAGES, type Language, errorText, isLanguage, useI18n } from "./i18n";
import type { AppState } from "./types";

interface Props {
  state: AppState;
  onDone: (state: AppState) => void;
  onCancel: () => void;
}

/** Application-wide preferences: UI language, terminal and AI agent used to open an Epic. */
export default function PreferencesDialog({ state, onDone, onCancel }: Props) {
  const { t, language: currentLanguage, setLanguage } = useI18n();
  const [language, setDraftLanguage] = useState<Language>(currentLanguage);
  const [terminal, setTerminal] = useState(state.terminal);
  const [terminalPath, setTerminalPath] = useState(state.terminalPath ?? "");
  const [harness, setHarness] = useState(state.harness);
  const [harnessCommand, setHarnessCommand] = useState(
    state.harnessCommand ?? "",
  );
  const [clientId, setClientId] = useState(state.oauthClientId ?? "");
  const [error, setError] = useState<unknown>(null);

  async function pickTerminal() {
    const path = await open({
      title: t("prefs.pickTerminalTitle"),
      defaultPath: "/Applications",
    });
    if (typeof path === "string") setTerminalPath(path);
  }

  async function save() {
    try {
      let next = await invoke<AppState>("set_preferences", {
        terminal,
        terminalPath: terminalPath || null,
        harness,
        harnessCommand: harnessCommand.trim() || null,
        language,
      });
      if (clientId.trim() !== (state.oauthClientId ?? "")) {
        next = await invoke<AppState>("set_oauth_client_id", { clientId });
      }
      setLanguage(language);
      onDone(next);
    } catch (e) {
      setError(e);
    }
  }

  return (
    <div className="backdrop" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>{t("prefs.title")}</h2>

        <label>
          {t("prefs.language")}
          <select
            value={language}
            onChange={(e) => {
              if (isLanguage(e.target.value)) setDraftLanguage(e.target.value);
            }}
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>

        <label>
          {t("prefs.terminal")}
          <select
            value={terminal}
            onChange={(e) => setTerminal(e.target.value as AppState["terminal"])}
          >
            <option value="iterm2">iTerm2</option>
            <option value="terminal">Terminal.app</option>
            <option value="custom">{t("prefs.terminalCustom")}</option>
          </select>
        </label>

        {terminal === "custom" && (
          <label>
            {t("prefs.terminalPath")}
            <div className="row">
              <input
                value={terminalPath}
                onChange={(e) => setTerminalPath(e.target.value)}
                placeholder={t("prefs.terminalPlaceholder")}
              />
              <button onClick={pickTerminal}>{t("prefs.browse")}</button>
            </div>
            <small>{t("prefs.terminalHint")}</small>
          </label>
        )}

        <label>
          {t("prefs.harness")}
          <select
            value={harness}
            onChange={(e) => setHarness(e.target.value as AppState["harness"])}
          >
            <option value="claude">Claude Code</option>
            <option value="opencode">OpenCode</option>
            <option value="custom">{t("prefs.harnessCustom")}</option>
          </select>
        </label>

        {harness === "custom" && (
          <label>
            {t("prefs.harnessCommand")}
            <input
              value={harnessCommand}
              onChange={(e) => setHarnessCommand(e.target.value)}
              placeholder={t("prefs.harnessPlaceholder")}
              spellCheck={false}
            />
            <small>{t("prefs.harnessHint")}</small>
          </label>
        )}

        <label>
          {t("setup.clientId")}
          <input
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder={t("setup.clientIdPlaceholder")}
            spellCheck={false}
          />
          <small>{t("setup.changeHint")}</small>
        </label>
        <GitLabAppHelp
          redirectUri={state.oauthRedirectUri}
          scopes={state.oauthScopes}
        />

        {error != null && <p className="error">{errorText(t, error)}</p>}
        <div className="row actions">
          <button onClick={onCancel}>{t("common.cancel")}</button>
          <button className="primary" onClick={save}>
            {t("common.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
