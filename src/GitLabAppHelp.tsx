import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { GITLAB_URL } from "./constants";
import { useI18n } from "./i18n";

function CopyValue({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard not available: the value stays visible and can be copied by hand.
    }
  }

  return (
    <>
      <code>{value}</code>{" "}
      <button className="copy" onClick={copy}>
        {copied ? t("setup.copied") : t("setup.copy")}
      </button>
    </>
  );
}

interface Props {
  redirectUri: string;
  /** Space-separated scopes, e.g. `api read_user`. */
  scopes: string;
  defaultOpen?: boolean;
}

/** Step-by-step help to create the GitLab OAuth application whose ID BrAId needs. */
export default function GitLabAppHelp({
  redirectUri,
  scopes,
  defaultOpen = false,
}: Props) {
  const { t } = useI18n();
  return (
    <details className="help" open={defaultOpen}>
      <summary>{t("setup.helpTitle")}</summary>
      <p>{t("setup.intro")}</p>
      <ol>
        <li>
          {t("setup.step1")}{" "}
          <button
            className="copy"
            onClick={() => openUrl(`${GITLAB_URL}/-/user_settings/applications`)}
          >
            {t("setup.openGitLab")}
          </button>
        </li>
        <li>
          {t("setup.step2")}
          <ul>
            <li>
              {t("setup.fieldName")}: <code>BrAId</code>
            </li>
            <li>
              {t("setup.fieldRedirect")}: <CopyValue value={redirectUri} />
            </li>
            <li>{t("setup.fieldConfidential")}</li>
            <li>
              {t("setup.fieldScopes")}:{" "}
              {scopes.split(" ").map((scope, i) => (
                <span key={scope}>
                  {i > 0 && ", "}
                  <code>{scope}</code>
                </span>
              ))}
            </li>
          </ul>
        </li>
        <li>{t("setup.step3")}</li>
      </ol>
    </details>
  );
}
