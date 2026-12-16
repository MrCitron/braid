import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Blocker } from "./types";

// English is the source language. A key ending in `_one` / `_other` is a plural form, chosen
// from the `count` parameter. GitLab status labels (`status::*`) are NOT translated: they stay
// English so that switching the UI language never changes what is stored in GitLab.
const en = {
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.loading": "Loading…",

  "auth.signIn": "Sign in to GitLab",
  "auth.waiting": "Waiting for the browser…",
  "auth.signOut": "Sign out",

  "header.noProject": "No project",
  "header.missing": " (missing)",
  "header.new": "New…",
  "header.open": "Open…",
  "header.settings": "Settings",
  "header.newEpic": "New Epic",
  "header.refresh": "Refresh",
  "header.sync": "Sync repos",
  "header.preferences": "Preferences",
  "sidebar.collapse": "Collapse the menu",
  "sidebar.expand": "Expand the menu",
  "sidebar.project": "Project",
  "toast.close": "Dismiss",
  "mr.show": "Show MRs",
  "mr.hide": "Hide MRs",

  "openProject.title": "Open a project",
  "openProject.filter": "BrAId project",

  "notice.noProject": 'No project: create one ("New…") or open a .braid file.',
  "notice.projectMissing":
    "The directory of project “{name}” cannot be found ({dir}).",
  "notice.relink": "Link to a new directory",
  "notice.noRepos": "No repo selected for this project.",
  "notice.chooseRepos": "Choose repos",
  "notice.syncing": "Syncing repos… {progress} {repo}",
  "notice.newEpicOpened":
    "The creation page was opened in your browser: the list refreshes when you come back.",

  "sync.done_one": "{count} repo synced.",
  "sync.done_other": "{count} repos synced.",
  "sync.partial": "{ok}/{total} repos synced. Failures: {failures}",

  "column.backlog": "Backlog",
  "column.in-progress": "In progress",
  "column.testing": "Testing",
  "column.done": "Done",

  "epic.open": "Open",
  "epic.openInGitLab": "Open Epic in GitLab",
  "epic.openInGitLabWithIid": "Open Epic &{iid} in GitLab",
  "epic.preparing": "Preparing…",
  "epic.archivedBadge": "task archived",
  "epic.clean": "Clean up the archived task",
  "epic.moved": "Epic &{iid} moved to “{column}”.",
  "epic.opened_one": "Epic &{iid} opened in {dir} ({count} worktree created).",
  "epic.opened_other": "Epic &{iid} opened in {dir} ({count} worktrees created).",
  "epic.skipped": " Skipped: {skipped}",
  "epic.statusNotUpdated": " Status not updated: {error}",
  "epic.backlogBlocked":
    "A task exists for Epic &{iid}: it cannot go back to the backlog.",
  "epic.dropUnknown": "Cannot move: Epic not identified.",

  "mr.unavailable": "MRs unavailable",
  "mr.summary": "MR {merged}/{total} merged",
  "mr.opened": "open",
  "mr.merged": "merged",
  "mr.closed": "closed",
  "mr.locked": "locked",
  "mr.draft": "draft",

  "restore.title": "Restore the task",
  "restore.message":
    "The task of Epic &{iid} is archived. Restore it in tasks/ so that it can be reopened?",
  "restore.ok": "Restore",
  "restore.cancel": "Cancel the move",

  "archive.title": "Archive the task",
  "archive.message":
    "Archive the task of Epic &{iid}? It will be moved to tasks/archived.",
  "archive.ok": "Archive",
  "archive.cancel": "Keep",

  "cleanup.blockedTitle": "Cleanup impossible",
  "cleanup.blockedMessage": "Unsaved work:\n\n{list}",
  "cleanup.confirmTitle": "Clean up the task",
  "cleanup.confirmMessage":
    "Permanently delete the archived task {task}?\n\nWill be deleted: the worktrees ({repos}), the local branch {task} of each repo and the directory. The Epic itself is not deleted.",
  "cleanup.none": "none",
  "cleanup.ok": "Delete",
  "cleanup.cancel": "Cancel",
  "cleanup.done": "Task {task} cleaned up.",

  "blocker.uncommitted": "{repo}: uncommitted changes in {detail}",
  "blocker.unpushed": "{repo}: local commits not pushed on {detail}",
  "blocker.checkFailed": "{repo}: check failed ({detail})",

  "project.titleNew": "New project",
  "project.titleEdit": "Project settings",
  "project.missingWarning":
    "Directory or project file not found. Choose the new directory of the project to link it.",
  "project.name": "Name",
  "project.group": "GitLab group",
  "project.groupHint":
    "Full path of the group (a pasted URL is accepted). Cannot be changed once repos are cloned.",
  "project.dir": "Working directory",
  "project.dirPlaceholder": "No directory chosen",
  "project.choose": "Choose…",
  "project.dirHint":
    "Contains the project file, repos/ (clones) and tasks/ (worktrees per Epic).",
  "project.dirHintMove": " Changing it moves your sources.",
  "project.pickDirTitle": "Project working directory",
  "project.dirRequired": "Choose a working directory",
  "project.repos": "Repos",
  "project.reposSelected_one": "{count} repo selected",
  "project.reposSelected_other": "{count} repos selected",
  "project.chooseRepos": "Choose repos…",
  "project.remove": "Remove from list",
  "project.create": "Create",
  "project.working": "Working…",
  "project.moveTitle": "Move the project directory",
  "project.moveMessage":
    "Do you want to move your sources from\n{from}\nto\n{to}?\n\nThe worktrees will be repaired. Agent conversations already opened in tasks can no longer be resumed with --continue (the path changes).",
  "project.moveOk": "Move",
  "project.removeTitle": "Remove the project",
  "project.removeMessage":
    "Remove this project from the list? The files in its directory are not deleted.",
  "project.removeOk": "Remove",

  "repoCleanup.keptTitle": "Local repos kept",
  "repoCleanup.keptMessage": "Deselected repos kept on disk:\n\n{list}",
  "repoCleanup.confirmTitle": "Delete local repos",
  "repoCleanup.confirmMessage":
    "Do you want to delete the local copy (repos/) of the deselected repos?\n\n{list}",
  "repoCleanup.ok": "Delete",
  "repoCleanup.cancel": "Keep",
  "repoCleanup.failedTitle": "Deletion incomplete",
  "repoCleanup.kept": "{repo}: kept ({reason})",
  "repoCleanup.worktrees_one":
    "{repo} ({count} worktree in tasks/ will stay on disk but git will stop working there)",
  "repoCleanup.worktrees_other":
    "{repo} ({count} worktrees in tasks/ will stay on disk but git will stop working there)",

  "picker.title": "Repos to clone",
  "picker.group": "Group {group}",
  "picker.loading": "Loading repos…",
  "picker.filter": "Filter…",
  "picker.checkAll": "Check all",
  "picker.uncheckAll": "Uncheck all",
  "picker.none": "No repo.",
  "picker.count":
    "{selected} / {total} repos selected. Unchecking a repo that is already cloned deletes nothing on disk.",
  "picker.ok": "Confirm",

  "setup.clientId": "GitLab application ID",
  "setup.clientIdPlaceholder": "Application ID from GitLab",
  "setup.helpTitle": "How do I get an application ID?",
  "setup.intro":
    "BrAId signs in to GitLab with an OAuth application that you create once in your own GitLab account. It is a public application (PKCE): no secret is needed.",
  "setup.step1": "In GitLab, open Preferences → Applications and add a new application.",
  "setup.openGitLab": "Open GitLab applications",
  "setup.step2": "Fill in the form:",
  "setup.fieldName": "Name",
  "setup.fieldRedirect": "Redirect URI",
  "setup.fieldConfidential":
    "Confidential: leave it unchecked (BrAId is a public client)",
  "setup.fieldScopes": "Scopes",
  "setup.step3":
    "Save the application, then paste its Application ID in the field above. The secret is not used by BrAId.",
  "setup.copy": "Copy",
  "setup.copied": "Copied",
  "setup.changeHint": "Changing the application ID signs you out.",

  "prefs.title": "Preferences",
  "prefs.language": "Language",
  "prefs.terminal": "Terminal used to open an Epic",
  "prefs.terminalCustom": "Custom",
  "prefs.terminalPath": "Terminal path",
  "prefs.terminalPlaceholder": "/Applications/Ghostty.app or path of a binary",
  "prefs.browse": "Browse…",
  "prefs.terminalHint":
    "With a custom terminal only the directory is opened: run your AI agent yourself.",
  "prefs.pickTerminalTitle": "Terminal (application or binary)",
  "prefs.harness": "AI agent used to open an Epic",
  "prefs.harnessCustom": "Custom",
  "prefs.harnessCommand": "Agent command",
  "prefs.harnessPlaceholder": "codex or gemini -i {prompt}",
  "prefs.harnessHint":
    "Command run in the task directory. Use {prompt} where the initial prompt should go, or omit it to append the prompt at the end.",

  "errors.notSignedIn": "Not signed in",
  "errors.sessionExpired": "Session expired, sign in again",
  "errors.loginTimeout": "Sign-in timed out",
  "errors.invalidState": "Invalid state parameter, sign-in cancelled",
  "errors.portUnavailable": "Port {port} unavailable: {detail}",
  "errors.groupNotFound": "Group {group} not found or not accessible",
  "errors.epicNotFound": "Epic &{iid} not found in {group}",
  "errors.statusNotApplied":
    "GitLab did not apply the status {status} (current labels: {labels})",
  "errors.noProjectFile": "No .{ext} file in {dir}",
  "errors.nameRequired": "The project name is required",
  "errors.groupRequired": "The GitLab group is required",
  "errors.projectExists":
    "A project already exists in this directory: use “Open”",
  "errors.groupLocked":
    "The group cannot be changed: this directory already contains repos of the previous group",
  "errors.pathMissing": "{path} does not exist",
  "errors.destinationInsideSource":
    "The destination cannot be inside the original directory",
  "errors.destinationNotEmpty": "{path} already exists and is not empty",
  "errors.worktreeRepairFailed":
    "Directory moved, but repairing the worktrees failed: {details}",
  "errors.noReposSelected": "No repo selected for this project",
  "errors.defaultBranchNotFound": "Default branch not found (empty repo?)",
  "errors.repoHasUnsavedWork": "Not deleted: unsaved work",
  "errors.noActiveTask": "No active task for this Epic",
  "errors.noArchivedTask": "No archived task for this Epic",
  "errors.alreadyExists": "{path} already exists",
  "errors.cleanupRefused": "Cleanup refused: unsaved work",
  "errors.unknownStatus": "Unknown status: {status}",
  "errors.backlogWithTask":
    "A task exists for this Epic: it cannot go back to the backlog",
  "errors.terminalNotConfigured": "Terminal path not configured",
  "errors.unknownTerminal": "Unknown terminal: {terminal}",
  "errors.harnessNotConfigured": "Agent command not configured",
  "errors.unknownHarness": "Unknown agent: {harness}",
  "errors.clientIdMissing": "GitLab application ID not configured",
  "errors.clientIdInvalid": "The application ID must not contain spaces",
} as const;

type Key = keyof typeof en;

const fr: Record<Key, string> = {
  "common.cancel": "Annuler",
  "common.save": "Enregistrer",
  "common.loading": "Chargement…",

  "auth.signIn": "Se connecter à GitLab",
  "auth.waiting": "En attente du navigateur…",
  "auth.signOut": "Se déconnecter",

  "header.noProject": "Aucun projet",
  "header.missing": " (introuvable)",
  "header.new": "Nouveau…",
  "header.open": "Ouvrir…",
  "header.settings": "Paramètres",
  "header.newEpic": "Nouvelle Epic",
  "header.refresh": "Rafraîchir",
  "header.sync": "Synchroniser les repos",
  "header.preferences": "Préférences",
  "sidebar.collapse": "Réduire le menu",
  "sidebar.expand": "Déplier le menu",
  "sidebar.project": "Projet",
  "toast.close": "Fermer",
  "mr.show": "Afficher les MR",
  "mr.hide": "Masquer les MR",

  "openProject.title": "Ouvrir un projet",
  "openProject.filter": "Projet BrAId",

  "notice.noProject":
    "Aucun projet : créez-en un (« Nouveau… ») ou ouvrez un fichier .braid.",
  "notice.projectMissing":
    "Le dossier du projet « {name} » est introuvable ({dir}).",
  "notice.relink": "Relier à un nouveau dossier",
  "notice.noRepos": "Aucun repo sélectionné pour ce projet.",
  "notice.chooseRepos": "Choisir les repos",
  "notice.syncing": "Synchronisation des repos… {progress} {repo}",
  "notice.newEpicOpened":
    "Page de création ouverte dans le navigateur : la liste se rafraîchira à votre retour.",

  "sync.done_one": "{count} repo synchronisé.",
  "sync.done_other": "{count} repos synchronisés.",
  "sync.partial": "{ok}/{total} repos synchronisés. Échecs : {failures}",

  "column.backlog": "Backlog",
  "column.in-progress": "En cours",
  "column.testing": "Testing",
  "column.done": "Terminé",

  "epic.open": "Ouvrir",
  "epic.openInGitLab": "Ouvrir l'Epic sur GitLab",
  "epic.openInGitLabWithIid": "Ouvrir l'Epic &{iid} sur GitLab",
  "epic.preparing": "Préparation…",
  "epic.archivedBadge": "task archivée",
  "epic.clean": "Nettoyer la task archivée",
  "epic.moved": "Epic &{iid} déplacée vers « {column} ».",
  "epic.opened_one": "Epic &{iid} ouverte dans {dir} ({count} worktree créé).",
  "epic.opened_other": "Epic &{iid} ouverte dans {dir} ({count} worktrees créés).",
  "epic.skipped": " Ignorés : {skipped}",
  "epic.statusNotUpdated": " Statut non mis à jour : {error}",
  "epic.backlogBlocked":
    "Une task existe pour l'Epic &{iid} : elle ne peut pas revenir au backlog.",
  "epic.dropUnknown": "Déplacement impossible : Epic non identifiée.",

  "mr.unavailable": "MR indisponibles",
  "mr.summary": "MR {merged}/{total} mergées",
  "mr.opened": "ouverte",
  "mr.merged": "mergée",
  "mr.closed": "fermée",
  "mr.locked": "verrouillée",
  "mr.draft": "brouillon",

  "restore.title": "Restaurer la task",
  "restore.message":
    "La task de l'Epic &{iid} est archivée. La restaurer dans tasks/ pour pouvoir la rouvrir ?",
  "restore.ok": "Restaurer",
  "restore.cancel": "Annuler le déplacement",

  "archive.title": "Archiver la task",
  "archive.message":
    "Archiver la task de l'Epic &{iid} ? Elle sera déplacée dans tasks/archived.",
  "archive.ok": "Archiver",
  "archive.cancel": "Garder",

  "cleanup.blockedTitle": "Nettoyage impossible",
  "cleanup.blockedMessage": "Travail non sauvegardé :\n\n{list}",
  "cleanup.confirmTitle": "Nettoyer la task",
  "cleanup.confirmMessage":
    "Supprimer définitivement la task archivée {task} ?\n\nSeront supprimés : les worktrees ({repos}), la branche locale {task} de chaque repo et le dossier. L'Epic n'est pas supprimée.",
  "cleanup.none": "aucun",
  "cleanup.ok": "Supprimer",
  "cleanup.cancel": "Annuler",
  "cleanup.done": "Task {task} nettoyée.",

  "blocker.uncommitted": "{repo} : modifications non commitées dans {detail}",
  "blocker.unpushed": "{repo} : commits locaux non poussés sur {detail}",
  "blocker.checkFailed": "{repo} : vérification impossible ({detail})",

  "project.titleNew": "Nouveau projet",
  "project.titleEdit": "Paramètres du projet",
  "project.missingWarning":
    "Dossier ou fichier projet introuvable. Choisissez le nouveau dossier du projet pour le relier.",
  "project.name": "Nom",
  "project.group": "Groupe GitLab",
  "project.groupHint":
    "Chemin complet du groupe (une URL collée est acceptée). Non modifiable une fois des repos clonés.",
  "project.dir": "Dossier de travail",
  "project.dirPlaceholder": "Aucun dossier choisi",
  "project.choose": "Choisir…",
  "project.dirHint":
    "Contient le fichier projet, repos/ (clones) et tasks/ (worktrees par Epic).",
  "project.dirHintMove": " Le changer déplace les sources.",
  "project.pickDirTitle": "Dossier de travail du projet",
  "project.dirRequired": "Choisissez un dossier de travail",
  "project.repos": "Repos",
  "project.reposSelected_one": "{count} repo sélectionné",
  "project.reposSelected_other": "{count} repos sélectionnés",
  "project.chooseRepos": "Choisir les repos…",
  "project.remove": "Retirer de la liste",
  "project.create": "Créer",
  "project.working": "En cours…",
  "project.moveTitle": "Déplacer le dossier du projet",
  "project.moveMessage":
    "Voulez-vous déplacer vos sources depuis\n{from}\nvers\n{to} ?\n\nLes worktrees seront réparés. Les conversations déjà ouvertes dans les tâches ne pourront plus être reprises avec --continue (le chemin change).",
  "project.moveOk": "Déplacer",
  "project.removeTitle": "Retirer le projet",
  "project.removeMessage":
    "Retirer ce projet de la liste ? Les fichiers du dossier ne sont pas supprimés.",
  "project.removeOk": "Retirer",

  "repoCleanup.keptTitle": "Repos locaux conservés",
  "repoCleanup.keptMessage":
    "Repos désélectionnés conservés sur le disque :\n\n{list}",
  "repoCleanup.confirmTitle": "Supprimer les repos locaux",
  "repoCleanup.confirmMessage":
    "Voulez-vous supprimer la copie locale (repos/) des repos désélectionnés ?\n\n{list}",
  "repoCleanup.ok": "Supprimer",
  "repoCleanup.cancel": "Conserver",
  "repoCleanup.failedTitle": "Suppression incomplète",
  "repoCleanup.kept": "{repo} : conservé ({reason})",
  "repoCleanup.worktrees_one":
    "{repo} ({count} worktree dans tasks/ restera sur le disque mais git n'y fonctionnera plus)",
  "repoCleanup.worktrees_other":
    "{repo} ({count} worktrees dans tasks/ resteront sur le disque mais git n'y fonctionnera plus)",

  "picker.title": "Repos à cloner",
  "picker.group": "Groupe {group}",
  "picker.loading": "Chargement des repos…",
  "picker.filter": "Filtrer…",
  "picker.checkAll": "Tout cocher",
  "picker.uncheckAll": "Tout décocher",
  "picker.none": "Aucun repo.",
  "picker.count":
    "{selected} / {total} repos sélectionnés. Décocher un repo déjà cloné ne supprime rien sur le disque.",
  "picker.ok": "Valider",

  "setup.clientId": "Identifiant de l'application GitLab",
  "setup.clientIdPlaceholder": "Application ID fourni par GitLab",
  "setup.helpTitle": "Comment obtenir un identifiant d'application ?",
  "setup.intro":
    "BrAId se connecte à GitLab avec une application OAuth que vous créez une fois dans votre propre compte GitLab. C'est une application publique (PKCE) : aucun secret n'est nécessaire.",
  "setup.step1":
    "Dans GitLab, ouvrez Preferences → Applications et ajoutez une nouvelle application.",
  "setup.openGitLab": "Ouvrir les applications GitLab",
  "setup.step2": "Remplissez le formulaire :",
  "setup.fieldName": "Name",
  "setup.fieldRedirect": "Redirect URI",
  "setup.fieldConfidential":
    "Confidential : laissez la case décochée (BrAId est un client public)",
  "setup.fieldScopes": "Scopes",
  "setup.step3":
    "Enregistrez l'application, puis collez son Application ID dans le champ ci-dessus. Le secret n'est pas utilisé par BrAId.",
  "setup.copy": "Copier",
  "setup.copied": "Copié",
  "setup.changeHint": "Changer l'identifiant de l'application vous déconnecte.",

  "prefs.title": "Préférences",
  "prefs.language": "Langue",
  "prefs.terminal": "Terminal utilisé pour ouvrir une Epic",
  "prefs.terminalCustom": "Personnalisé",
  "prefs.terminalPath": "Chemin du terminal",
  "prefs.terminalPlaceholder":
    "/Applications/Ghostty.app ou chemin d'un binaire",
  "prefs.browse": "Parcourir…",
  "prefs.terminalHint":
    "Avec un terminal personnalisé, seul le dossier est ouvert : lancez votre agent vous-même.",
  "prefs.pickTerminalTitle": "Terminal (application ou binaire)",
  "prefs.harness": "Agent IA utilisé pour ouvrir une Epic",
  "prefs.harnessCustom": "Personnalisé",
  "prefs.harnessCommand": "Commande de l'agent",
  "prefs.harnessPlaceholder": "codex ou gemini -i {prompt}",
  "prefs.harnessHint":
    "Commande exécutée dans le dossier de la task. Utilisez {prompt} là où le prompt initial doit être inséré, ou omettez-le pour l'ajouter en fin de commande.",

  "errors.notSignedIn": "Non connecté",
  "errors.sessionExpired": "Session expirée, reconnectez-vous",
  "errors.loginTimeout": "Délai de connexion dépassé",
  "errors.invalidState": "Paramètre state invalide, connexion annulée",
  "errors.portUnavailable": "Port {port} indisponible : {detail}",
  "errors.groupNotFound": "Groupe {group} introuvable ou sans accès",
  "errors.epicNotFound": "Epic &{iid} introuvable dans {group}",
  "errors.statusNotApplied":
    "GitLab n'a pas appliqué le statut {status} (labels actuels : {labels})",
  "errors.noProjectFile": "Aucun fichier .{ext} dans {dir}",
  "errors.nameRequired": "Le nom du projet est requis",
  "errors.groupRequired": "Le groupe GitLab est requis",
  "errors.projectExists":
    "Un projet existe déjà dans ce dossier : utilisez « Ouvrir »",
  "errors.groupLocked":
    "Le groupe ne peut pas changer : ce dossier contient déjà des repos de l'ancien groupe",
  "errors.pathMissing": "{path} n'existe pas",
  "errors.destinationInsideSource":
    "La destination ne peut pas être dans le dossier d'origine",
  "errors.destinationNotEmpty": "{path} existe déjà et n'est pas vide",
  "errors.worktreeRepairFailed":
    "Dossier déplacé, mais la réparation des worktrees a échoué : {details}",
  "errors.noReposSelected": "Aucun repo sélectionné pour ce projet",
  "errors.defaultBranchNotFound":
    "Branche par défaut introuvable (repo vide ?)",
  "errors.repoHasUnsavedWork": "Non supprimé : travail non sauvegardé",
  "errors.noActiveTask": "Aucune task active pour cette Epic",
  "errors.noArchivedTask": "Aucune task archivée pour cette Epic",
  "errors.alreadyExists": "{path} existe déjà",
  "errors.cleanupRefused": "Nettoyage refusé : travail non sauvegardé",
  "errors.unknownStatus": "Statut inconnu : {status}",
  "errors.backlogWithTask":
    "Une task existe pour cette Epic : retour au backlog impossible",
  "errors.terminalNotConfigured": "Chemin du terminal non configuré",
  "errors.unknownTerminal": "Terminal inconnu : {terminal}",
  "errors.harnessNotConfigured": "Commande de l'agent non configurée",
  "errors.unknownHarness": "Agent inconnu : {harness}",
  "errors.clientIdMissing": "Identifiant d'application GitLab non configuré",
  "errors.clientIdInvalid": "L'identifiant d'application ne doit pas contenir d'espaces",
};

export type Language = "en" | "fr";

/** Native names, shown in the language selector. */
export const LANGUAGES: Record<Language, string> = {
  en: "English",
  fr: "Français",
};

const dictionaries: Record<Language, Record<string, string>> = { en, fr };

type StripPlural<K> = K extends `${infer Base}_${"one" | "other"}` ? Base : K;
export type TKey = StripPlural<Key>;
export type Params = Record<string, string | number>;
export type TFunction = (key: TKey, params?: Params) => string;

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && value in LANGUAGES;
}

export function detectLanguage(): Language {
  const preferred = navigator.language?.toLowerCase().split("-")[0];
  return isLanguage(preferred) ? preferred : "en";
}

function translate(language: Language, key: TKey, params?: Params): string {
  const dict = dictionaries[language];
  let entry: string | undefined;
  if (typeof params?.count === "number") {
    const rule = new Intl.PluralRules(language).select(params.count);
    entry = dict[`${key}_${rule}`] ?? dict[`${key}_other`];
  }
  entry ??= dict[key] ?? dictionaries.en[key];
  if (entry === undefined) return key;
  return entry.replace(/\{(\w+)\}/g, (_, name: string) =>
    String(params?.[name] ?? `{${name}}`),
  );
}

interface I18n {
  language: Language;
  setLanguage: (language: Language) => void;
  t: TFunction;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(detectLanguage);
  const t = useCallback<TFunction>(
    (key, params) => translate(language, key, params),
    [language],
  );
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const value = useMemo(() => ({ language, setLanguage, t }), [language, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside <I18nProvider>");
  return context;
}

/**
 * Text of an error coming from the backend. User-facing errors are `i18n:<key>[:<json args>]`
 * and get translated; anything else (git, GitLab...) is technical text shown as is.
 */
export function errorText(t: TFunction, error: unknown): string {
  const raw =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : String(error);
  const match = /^i18n:([\w.]+)(?::([\s\S]*))?$/.exec(raw);
  if (!match) return raw;
  try {
    const params = match[2] ? (JSON.parse(match[2]) as Params) : undefined;
    return t(match[1] as TKey, params);
  } catch {
    return raw;
  }
}

export function blockerText(t: TFunction, blocker: Blocker): string {
  return t(`blocker.${blocker.kind}`, {
    repo: blocker.repo,
    detail: blocker.detail ?? "",
  });
}
