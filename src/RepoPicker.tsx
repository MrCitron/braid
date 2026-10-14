import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText, useI18n } from "./i18n";

interface Props {
  groupPath: string;
  selected: string[];
  onDone: (repos: string[]) => void;
  onCancel: () => void;
}

export default function RepoPicker({
  groupPath,
  selected,
  onDone,
  onCancel,
}: Props) {
  const { t } = useI18n();
  const [available, setAvailable] = useState<string[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set(selected));
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    invoke<string[]>("list_group_repos", { groupPath })
      .then(setAvailable)
      .catch(setError);
  }, [groupPath]);

  const visible = useMemo(
    () =>
      (available ?? []).filter((r) =>
        r.toLowerCase().includes(filter.trim().toLowerCase()),
      ),
    [available, filter],
  );

  function toggle(repo: string) {
    const next = new Set(chosen);
    if (!next.delete(repo)) next.add(repo);
    setChosen(next);
  }

  function setVisible(checked: boolean) {
    const next = new Set(chosen);
    for (const repo of visible) checked ? next.add(repo) : next.delete(repo);
    setChosen(next);
  }

  // Repos that are checked but no longer in the group (deleted, archived) are dropped.
  const result = (available ?? []).filter((r) => chosen.has(r));

  return (
    <div className="backdrop top" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>{t("picker.title")}</h2>
        <small>{t("picker.group", { group: groupPath })}</small>
        {error != null && <p className="error">{errorText(t, error)}</p>}
        {!available && error == null && <p>{t("picker.loading")}</p>}
        {available && (
          <>
            <div className="row">
              <input
                placeholder={t("picker.filter")}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <button onClick={() => setVisible(true)}>
                {t("picker.checkAll")}
              </button>
              <button onClick={() => setVisible(false)}>
                {t("picker.uncheckAll")}
              </button>
            </div>
            <div className="repo-list">
              {visible.map((repo) => (
                <label key={repo} className="check">
                  <input
                    type="checkbox"
                    checked={chosen.has(repo)}
                    onChange={() => toggle(repo)}
                  />
                  {repo}
                </label>
              ))}
              {visible.length === 0 && <p>{t("picker.none")}</p>}
            </div>
            <small>
              {t("picker.count", {
                selected: result.length,
                total: available.length,
              })}
            </small>
          </>
        )}
        <div className="row actions">
          <button onClick={onCancel}>{t("common.cancel")}</button>
          <button
            className="primary"
            disabled={!available}
            onClick={() => onDone(result)}
          >
            {t("picker.ok")}
          </button>
        </div>
      </div>
    </div>
  );
}
