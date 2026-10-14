use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    auth,
    config::*,
    error::coded_with,
};

#[derive(Serialize, Deserialize)]
pub struct User {
    pub username: String,
    pub name: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Epic {
    pub id: String,
    pub iid: String,
    pub title: String,
    pub description: String,
    pub web_url: String,
    pub group_path: String,
    pub state: String,
    pub labels: Vec<String>,
}

#[derive(Clone)]
pub struct Project {
    /// Path relative to the group, e.g. `iac` or `data/dataform`.
    pub rel_path: String,
    pub ssh_url: String,
}

async fn graphql(query: &str, variables: Value) -> Result<Value, String> {
    let token = auth::access_token().await?;
    let resp = reqwest::Client::new()
        .post(format!("{GITLAB_URL}/api/graphql"))
        .bearer_auth(token)
        .json(&json!({ "query": query, "variables": variables }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("GitLab responded with {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    if let Some(errors) = body.get("errors") {
        return Err(format!("GraphQL error: {errors}"));
    }
    Ok(body["data"].clone())
}

/// Walks through all the pages of `group.<connection>`.
/// The query must declare `$fullPath` and `$after`, and request `pageInfo { hasNextPage endCursor }`.
async fn fetch_all(group: &str, query: &str, connection: &str) -> Result<Vec<Value>, String> {
    fetch_all_with(group, query, connection, json!({})).await
}

/// Like `fetch_all`, with extra variables (a JSON object).
async fn fetch_all_with(
    group: &str,
    query: &str,
    connection: &str,
    extra: Value,
) -> Result<Vec<Value>, String> {
    let mut nodes = Vec::new();
    let mut after: Option<String> = None;
    loop {
        let mut variables = extra.clone();
        variables["fullPath"] = json!(group);
        variables["after"] = json!(after);
        let data = graphql(query, variables).await?;
        let page = &data["group"][connection];
        if page.is_null() {
            return Err(coded_with("errors.groupNotFound", json!({ "group": group })));
        }
        nodes.extend(page["nodes"].as_array().cloned().unwrap_or_default());
        if page["pageInfo"]["hasNextPage"].as_bool() != Some(true) {
            return Ok(nodes);
        }
        after = page["pageInfo"]["endCursor"].as_str().map(String::from);
    }
}

pub async fn current_user() -> Result<User, String> {
    let data = graphql("query { currentUser { username name } }", json!({})).await?;
    serde_json::from_value(data["currentUser"].clone()).map_err(|e| e.to_string())
}

const EPICS_QUERY: &str = r#"
query($fullPath: ID!, $after: String) {
  group(fullPath: $fullPath) {
    epics(state: opened, first: 100, after: $after, includeDescendantGroups: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        iid
        title
        description
        webUrl
        state
        group { fullPath }
        labels { nodes { title } }
      }
    }
  }
}"#;

/// Open Epics of the group (subgroups included).
pub async fn list_epics(group: &str) -> Result<Vec<Epic>, String> {
    let nodes = fetch_all(group, EPICS_QUERY, "epics").await?;
    Ok(nodes
        .iter()
        .map(|node| {
            let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
            Epic {
                id: text(&node["id"]),
                iid: text(&node["iid"]),
                title: text(&node["title"]),
                description: text(&node["description"]),
                web_url: text(&node["webUrl"]),
                group_path: text(&node["group"]["fullPath"]),
                state: text(&node["state"]),
                labels: node["labels"]["nodes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|l| l["title"].as_str().map(String::from))
                    .collect(),
            }
        })
        .collect())
}

const PROJECTS_QUERY: &str = r#"
query($fullPath: ID!, $after: String) {
  group(fullPath: $fullPath) {
    projects(includeSubgroups: true, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { fullPath sshUrlToRepo archived }
    }
  }
}"#;

/// Active (non-archived) repos of the group, subgroups included.
pub async fn list_projects(group: &str) -> Result<Vec<Project>, String> {
    let nodes = fetch_all(group, PROJECTS_QUERY, "projects").await?;
    Ok(nodes
        .iter()
        .filter(|n| n["archived"].as_bool() != Some(true))
        .filter_map(|n| {
            let full_path = n["fullPath"].as_str()?;
            Some(Project {
                rel_path: full_path
                    .strip_prefix(&format!("{group}/"))
                    .unwrap_or(full_path)
                    .to_string(),
                ssh_url: n["sshUrlToRepo"].as_str()?.to_string(),
            })
        })
        .collect())
}

const LABELS_QUERY: &str = r#"
query($fullPath: ID!, $after: String) {
  group(fullPath: $fullPath) {
    labels(searchTerm: "status::", includeAncestorGroups: true, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { id title }
    }
  }
}"#;

const LABEL_CREATE: &str = r#"
mutation($input: LabelCreateInput!) {
  labelCreate(input: $input) { label { id title } errors }
}"#;

const EPIC_UPDATE: &str = r#"
mutation($input: UpdateEpicInput!) {
  updateEpic(input: $input) { epic { labels { nodes { title } } } errors }
}"#;

const EPIC_LABELS_QUERY: &str = r#"
query($fullPath: ID!, $iid: ID!) {
  group(fullPath: $fullPath) { epic(iid: $iid) { labels { nodes { title } } } }
}"#;

fn label_color(status: &str) -> &'static str {
    match status {
        "in-progress" => "#1f75cb",
        "testing" => "#c17d10",
        "done" => "#108548",
        _ => "#6b7280",
    }
}

/// `gid://gitlab/GroupLabel/123` -> `123`: `updateEpic` silently ignores global ids.
fn numeric_id(gid: &str) -> &str {
    gid.rsplit('/').next().unwrap_or(gid)
}

fn check_errors(value: &Value, what: &str) -> Result<(), String> {
    match value["errors"].as_array() {
        Some(errors) if !errors.is_empty() => Err(format!("{what}: {}", Value::Array(errors.clone()))),
        _ => Ok(()),
    }
}

/// Sets the status of an Epic through the scoped labels `status::*` (`None` = backlog, no label).
/// Missing labels are created in the project group. Returns the labels of the Epic.
///
/// The status labels are always the English ones, whatever the UI language, so that the board
/// stays consistent for everyone who uses the same GitLab group.
pub async fn set_epic_status(
    project_group: &str,
    epic_group: &str,
    iid: &str,
    status: Option<&str>,
) -> Result<Vec<String>, String> {
    let existing = fetch_all(project_group, LABELS_QUERY, "labels").await?;
    let mut ids: Vec<(String, String)> = existing
        .iter()
        .filter_map(|l| Some((l["title"].as_str()?.to_string(), l["id"].as_str()?.to_string())))
        .filter(|(title, _)| title.starts_with("status::"))
        .collect();

    let mut add = Vec::new();
    if let Some(status) = status {
        let title = format!("status::{status}");
        let id = match ids.iter().find(|(t, _)| *t == title) {
            Some((_, id)) => id.clone(),
            None => {
                let data = graphql(
                    LABEL_CREATE,
                    json!({ "input": {
                        "groupPath": project_group,
                        "title": title,
                        "color": label_color(status),
                    }}),
                )
                .await?;
                check_errors(&data["labelCreate"], "label creation")?;
                let id = data["labelCreate"]["label"]["id"]
                    .as_str()
                    .ok_or("created label has no id")?
                    .to_string();
                ids.push((title.clone(), id.clone()));
                id
            }
        };
        add.push(id);
    }
    let remove: Vec<&str> = ids
        .iter()
        .map(|(_, id)| id)
        .filter(|id| !add.contains(id))
        .map(|id| numeric_id(id))
        .collect();
    let add: Vec<&str> = add.iter().map(|id| numeric_id(id)).collect();

    let data = graphql(
        EPIC_UPDATE,
        json!({ "input": {
            "groupPath": epic_group,
            "iid": iid,
            "addLabelIds": add,
            "removeLabelIds": remove,
        }}),
    )
    .await?;
    check_errors(&data["updateEpic"], "epic update")?;

    // The mutation response may reflect the labels from before the update: read them again.
    let data = graphql(EPIC_LABELS_QUERY, json!({ "fullPath": epic_group, "iid": iid })).await?;
    let epic = &data["group"]["epic"];
    if epic.is_null() {
        return Err(coded_with(
            "errors.epicNotFound",
            json!({ "iid": iid, "group": epic_group }),
        ));
    }
    let labels: Vec<String> = epic["labels"]["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|l| l["title"].as_str().map(String::from))
        .collect();

    let wanted = status.map(|s| format!("status::{s}"));
    let applied = match &wanted {
        Some(label) => labels.contains(label),
        None => !labels.iter().any(|l| l.starts_with("status::")),
    };
    if !applied {
        return Err(coded_with(
            "errors.statusNotApplied",
            json!({
                "status": wanted.as_deref().unwrap_or("backlog"),
                "labels": labels.join(", "),
            }),
        ));
    }
    Ok(labels)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequest {
    pub id: String,
    pub iid: String,
    pub title: String,
    pub web_url: String,
    /// `opened`, `merged`, `closed` or `locked`.
    pub state: String,
    pub draft: bool,
    /// Full path of the repo, e.g. `my-org/my-group/iac`.
    pub project: String,
    /// Status of the latest pipeline (`SUCCESS`, `FAILED`, `RUNNING`...), if any.
    pub pipeline: Option<String>,
}

const MRS_QUERY: &str = r#"
query($fullPath: ID!, $after: String, $search: String, $branches: [String!]) {
  group(fullPath: $fullPath) {
    mergeRequests(includeSubgroups: true, state: all, search: $search, sourceBranches: $branches, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        iid
        title
        webUrl
        state
        draft
        description
        project { fullPath }
        headPipeline { status }
      }
    }
  }
}"#;

/// True if `text` contains `reference` and it is not the prefix of a longer reference
/// (`g&1` must not match `g&12`).
fn mentions(text: &str, reference: &str) -> bool {
    text.match_indices(reference).any(|(i, _)| {
        !text[i + reference.len()..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit())
    })
}

/// Merge requests linked to an Epic: the ones whose description cites `<Epic group>&<iid>`, plus
/// the ones whose source branch is `branch` (name of the local task) when there is one.
pub async fn list_merge_requests(
    project_group: &str,
    epic_group: &str,
    iid: &str,
    branch: Option<&str>,
) -> Result<Vec<MergeRequest>, String> {
    let reference = format!("{epic_group}&{iid}");
    let mut nodes: Vec<Value> = fetch_all_with(
        project_group,
        MRS_QUERY,
        "mergeRequests",
        json!({ "search": reference }),
    )
    .await?
    .into_iter()
    .filter(|n| mentions(n["description"].as_str().unwrap_or_default(), &reference))
    .collect();

    if let Some(branch) = branch {
        nodes.extend(
            fetch_all_with(
                project_group,
                MRS_QUERY,
                "mergeRequests",
                json!({ "branches": [branch] }),
            )
            .await?,
        );
    }

    let mut mrs: Vec<MergeRequest> = Vec::new();
    for node in &nodes {
        let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let id = text(&node["id"]);
        if mrs.iter().any(|m| m.id == id) {
            continue;
        }
        mrs.push(MergeRequest {
            id,
            iid: text(&node["iid"]),
            title: text(&node["title"]),
            web_url: text(&node["webUrl"]),
            state: text(&node["state"]),
            draft: node["draft"].as_bool().unwrap_or(false),
            project: text(&node["project"]["fullPath"]),
            pipeline: node["headPipeline"]["status"].as_str().map(String::from),
        });
    }
    mrs.sort_by(|a, b| a.project.cmp(&b.project).then(a.iid.cmp(&b.iid)));
    Ok(mrs)
}
