/**
 * Every name the hub puts into someone else's system lives here, so renaming the project is one
 * edit (plus the folder, package and branch). The tag on SLOs and rules is HUB_TAG in resources.ts.
 */

/** MCP server name, and the base of the Kibana connector name (`<HUB_NAME>-<worktree>`). */
export const HUB_NAME = 'kibana-data-hub';

/** Prefix of the Agent Builder tool ids (`data_hub.recommend`). Tool ids allow underscores, not hyphens. */
export const TOOL_NAMESPACE = 'data_hub';

export const AGENT_ID = 'kibana-data-hub';
export const AGENT_NAME = 'Kibana Data Hub';
