import { Globe, Layers, LayoutGrid, Pencil, Search, SquareTerminal, } from 'lucide-react';
import { isMcpTool, isSubagentItem, parseMcpToolIdentity } from '@inspector/chat-core';
import { titleCaseWords } from '../helpers/mcpDisplay';
export function isToolVisible(tool) {
    if (tool.toolName?.toLowerCase() === 'toolsearch')
        return false;
    if (tool.status === 'started') {
        if (isMcpToolItem(tool))
            return true;
        const payload = tool.payload;
        const args = payload?.args;
        const command = args?.command || args?.cmd || '';
        const streamingOutput = payload?.streamingOutput || '';
        if (!command && !streamingOutput)
            return false;
    }
    return true;
}
export function isMcpToolItem(tool) {
    return tool.tool?.protocol === 'mcp' || isMcpTool(tool.toolName);
}
function getMcpServerName(tool) {
    const payload = tool.payload;
    const args = payload?.args;
    const metadataServer = tool.tool?.mcp?.serverId;
    if (typeof metadataServer === 'string' && metadataServer.trim())
        return metadataServer;
    if (typeof args?.server === 'string' && args.server.trim())
        return args.server;
    const label = tool.label || '';
    if (label.includes(':')) {
        const server = label.split(':').at(-1);
        if (server?.trim())
            return server;
    }
    const parsed = parseMcpToolIdentity(tool.toolName);
    if (parsed?.serverId)
        return parsed.serverId;
    return null;
}
export function getMcpSummary(tools) {
    const serverNames = tools
        .map(getMcpServerName)
        .filter((name) => Boolean(name));
    const uniqueNames = [...new Set(serverNames)];
    if (uniqueNames.length === 1)
        return titleCaseWords(uniqueNames[0]);
    if (uniqueNames.length > 1)
        return `${uniqueNames.length} MCP servers`;
    return tools.length === 1 ? 'MCP' : `${tools.length} MCP tools`;
}
export function getExploreToolCategory(tool) {
    const label = (tool.label || '').toLowerCase();
    const toolName = (tool.toolName || '').toLowerCase();
    const kind = tool.tool?.kind;
    if (kind === 'skill' || toolName === 'skill')
        return 'skill';
    if (isMcpToolItem(tool))
        return 'mcp';
    if (kind === 'edit' || kind === 'write' || /\b(edit|write|patch|modify)\b/.test(label))
        return 'edit';
    if (toolName === 'webfetch' || label.includes('fetch'))
        return 'fetch';
    if (label.includes('read') || toolName.includes('read') || kind === 'read')
        return 'read';
    if (label.includes('list') ||
        /\bls\b/.test(label) ||
        /\bls\b/.test(toolName) ||
        toolName.includes('glob') ||
        kind === 'ls')
        return 'directory';
    if (label.includes('grep') ||
        label.includes('search') ||
        toolName.includes('grep') ||
        toolName.includes('search') ||
        kind === 'grep')
        return 'search';
    if (label.includes('running') ||
        label.includes('command') ||
        label.includes('bash') ||
        label.includes('shell') ||
        toolName.includes('bash') ||
        toolName.includes('shell') ||
        toolName.includes('exec') ||
        kind === 'terminal')
        return 'command';
    return 'generic';
}
export function getExploreCategoryIcon(category) {
    switch (category) {
        case 'read':
        case 'directory':
        case 'search':
            return Search;
        case 'command':
            return SquareTerminal;
        case 'edit':
            return Pencil;
        case 'fetch':
            return Globe;
        case 'mcp':
        case 'skill':
            return Layers;
        case 'generic':
            return LayoutGrid;
    }
}
function getExploreToolIcon(tool) {
    if (tool.tool?.protocol === 'web' && getExploreToolCategory(tool) === 'search')
        return Globe;
    return getExploreCategoryIcon(getExploreToolCategory(tool));
}
export function getLastExploreToolIcon(tools) {
    const lastTool = [...tools].reverse().find((tool) => !isSubagentItem(tool.tool, tool.toolName));
    return lastTool ? getExploreToolIcon(lastTool) : null;
}
function getMcpStatusVerb(tool) {
    const payload = tool.payload;
    const result = payload?.result;
    if (result?.error)
        return 'Failed';
    switch (tool.status) {
        case 'started':
            return 'Using';
        case 'skipped':
            return 'Skipped';
        case 'cancelled':
            return 'Cancelled';
        case 'pending':
            return 'Waiting for';
        default:
            return 'Used';
    }
}
function getStringArg(tool, names) {
    const payload = tool.payload;
    const args = payload?.args;
    for (const name of names) {
        const value = args?.[name];
        if (typeof value === 'string' && value.trim())
            return value.trim();
    }
    return null;
}
function quoteSearchQuery(query) {
    return query.startsWith('"') || query.startsWith("'") ? query : `"${query}"`;
}
function stripSearchActionPrefix(label) {
    return label.trim().replace(/^search(?:ed|ing)?\b\s*/i, '').trim();
}
function isGenericSearchLabel(label) {
    return /^(?:search|searched|searching)$/i.test(label.trim());
}
export function getSearchDetailLabel(tool, fallbackLabel, scope = 'workspace') {
    const query = getStringArg(tool, ['query', 'pattern', 'regex', 'term']);
    if (query)
        return scope === 'web' ? `web for ${query}` : `for ${query}`;
    const stripped = stripSearchActionPrefix(fallbackLabel);
    if (!stripped || isGenericSearchLabel(stripped)) {
        return scope === 'web' ? 'web' : 'workspace';
    }
    if (scope === 'web') {
        const withoutWeb = stripped.replace(/^web(?:\s+for)?\b\s*/i, '').trim();
        if (!withoutWeb || isGenericSearchLabel(withoutWeb))
            return 'web';
        return `web for ${withoutWeb.replace(/^for\s+/i, '')}`;
    }
    return stripped;
}
export function getCompletedActionLabel(label, tool) {
    const trimmed = label.trim();
    const category = getExploreToolCategory(tool);
    const lowerToolName = (tool.toolName || '').toLowerCase();
    const query = getStringArg(tool, ['query', 'pattern', 'regex', 'term']);
    if (category === 'command') {
        if (/^run:\s*/i.test(trimmed))
            return trimmed.replace(/^run:\s*/i, 'Ran ');
        if (/^running\s+/i.test(trimmed))
            return trimmed.replace(/^running\s+/i, 'Ran ');
    }
    if (category === 'search') {
        if (/^search for\s+/i.test(trimmed))
            return trimmed.replace(/^search/i, 'Searched');
        if (/^searching web for\s+/i.test(trimmed))
            return trimmed.replace(/^searching/i, 'Searched');
        if (/^searching web$/i.test(trimmed)) {
            return query ? `Searched web for ${quoteSearchQuery(query)}` : 'Searched web';
        }
        if (/^searching$/i.test(trimmed)) {
            return lowerToolName.includes('websearch')
                ? query ? `Searched web for ${quoteSearchQuery(query)}` : 'Searched web'
                : query ? `Searched for ${quoteSearchQuery(query)}` : 'Searched';
        }
    }
    return trimmed;
}
export function getCompactNestedToolLabel(tool) {
    if (isMcpToolItem(tool))
        return `${getMcpStatusVerb(tool)} ${getMcpSummary([tool])}`;
    if (tool.label?.trim())
        return getCompletedActionLabel(tool.label, tool);
    const category = getExploreToolCategory(tool);
    switch (category) {
        case 'command': {
            const command = getStringArg(tool, ['command', 'cmd', 'script']);
            return command ? `Ran ${command}` : 'Ran command';
        }
        case 'read': {
            const path = getStringArg(tool, ['filePath', 'path', 'filename']);
            return path ? `Read ${path}` : 'Read file';
        }
        case 'directory': {
            const path = getStringArg(tool, ['path', 'directory']);
            return path ? `Listed ${path}` : 'Listed directory';
        }
        case 'search': {
            const query = getStringArg(tool, ['query', 'pattern', 'regex', 'term']);
            return query ? `Searched for ${quoteSearchQuery(query)}` : 'Searched code';
        }
        case 'edit': {
            const path = getStringArg(tool, ['filePath', 'path', 'filename']);
            return path ? `Edited ${path}` : 'Edited file';
        }
        case 'fetch': {
            const url = getStringArg(tool, ['url', 'href']);
            return url ? `Fetched ${url}` : 'Fetched web content';
        }
        case 'skill': {
            const name = getStringArg(tool, ['name', 'skill']);
            return name ? `Ran ${name}` : 'Ran skill';
        }
        case 'generic':
        case 'mcp':
            return tool.toolName || 'Used tool';
    }
}
export function extractTaskDescription(items) {
    const taskTool = items.find((item) => item.kind === 'tool' && isSubagentItem(item.tool, item.toolName));
    if (!taskTool)
        return null;
    const payload = taskTool.payload;
    const args = payload?.args;
    const description = args?.description || null;
    if (!description)
        return null;
    const cleaned = description.replace(/^explor(e|ing|ed)\s*/i, '').trim();
    return cleaned || null;
}
export function generateExploreSummary(items) {
    const tools = items.filter((item) => item.kind === 'tool' && isToolVisible(item));
    if (tools.length === 0)
        return '';
    let filesRead = 0;
    let filesEdited = 0;
    let directoriesListed = 0;
    let commandsRun = 0;
    let searches = 0;
    let webFetches = 0;
    let mcpTools = 0;
    let skills = 0;
    let other = 0;
    for (const tool of tools) {
        if (isSubagentItem(tool.tool, tool.toolName))
            continue;
        const category = getExploreToolCategory(tool);
        if (category === 'skill')
            skills += 1;
        else if (category === 'mcp')
            mcpTools += 1;
        else if (category === 'edit')
            filesEdited += 1;
        else if (category === 'fetch')
            webFetches += 1;
        else if (category === 'read')
            filesRead += 1;
        else if (category === 'directory')
            directoriesListed += 1;
        else if (category === 'search')
            searches += 1;
        else if (category === 'command')
            commandsRun += 1;
        else
            other += 1;
    }
    const parts = [];
    if (filesRead > 0)
        parts.push(`${filesRead} ${filesRead === 1 ? 'file' : 'files'}`);
    if (filesEdited > 0)
        parts.push(`${filesEdited} ${filesEdited === 1 ? 'file edit' : 'file edits'}`);
    if (skills > 0)
        parts.push(`${skills} ${skills === 1 ? 'skill' : 'skills'}`);
    if (directoriesListed > 0)
        parts.push(`${directoriesListed} ${directoriesListed === 1 ? 'directory' : 'directories'}`);
    if (searches > 0)
        parts.push(`${searches} ${searches === 1 ? 'search' : 'searches'}`);
    if (commandsRun > 0)
        parts.push(`${commandsRun} ${commandsRun === 1 ? 'command' : 'commands'}`);
    if (webFetches > 0)
        parts.push(`${webFetches} ${webFetches === 1 ? 'fetch' : 'fetches'}`);
    if (mcpTools > 0)
        parts.push(`${mcpTools} MCP ${mcpTools === 1 ? 'tool' : 'tools'}`);
    if (other > 0)
        parts.push(`${other} ${other === 1 ? 'action' : 'actions'}`);
    if (parts.length === 0)
        return '';
    if (parts.length === 1)
        return parts[0];
    if (parts.length === 2)
        return `${parts[0]} and ${parts[1]}`;
    return parts.slice(0, -1).join(', ') + ', and ' + parts[parts.length - 1];
}
