import type { HostShellKind, SessionMode, SlashCommandDef } from '../../shared/types';

export type ResolvedSlashResult =
  | { kind: 'plain'; text: string }
  | { kind: 'shell'; shell?: HostShellKind; command: string }
  | { kind: 'action'; action: 'next' | 'cycle' | 'note' | 'settings' | 'usage'; arg: string }
  | {
      kind: 'prompt';
      command: SlashCommandDef;
      expandedText: string;
      ultraBoost?: boolean;
    };

/**
 * Resolve a user input string that may start with `/command [args]`.
 */
export function resolveSlashInput(
  rawInput: string,
  commands: SlashCommandDef[],
  mode: SessionMode
): ResolvedSlashResult {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('/')) {
    return { kind: 'plain', text: trimmed };
  }

  const spaceIdx = trimmed.search(/\s/);
  const cmdToken = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

  // Built-in shell shortcuts
  if (cmdToken === '/ps' || cmdToken === '/powershell') {
    return { kind: 'shell', shell: 'powershell', command: arg };
  }
  if (cmdToken === '/cmd') {
    return { kind: 'shell', shell: 'cmd', command: arg };
  }
  if (cmdToken === '/shell' || cmdToken === '/sh' || cmdToken === '/bash') {
    return {
      kind: 'shell',
      shell: cmdToken === '/sh' ? 'sh' : cmdToken === '/bash' ? 'bash' : undefined,
      command: arg,
    };
  }

  // Built-in UI actions
  if (cmdToken === '/usage' || cmdToken === '/stats' || cmdToken === '/cost') {
    return { kind: 'action', action: 'usage', arg };
  }
  if (cmdToken === '/settings' || cmdToken === '/model' || cmdToken === '/models') {
    return { kind: 'action', action: 'settings', arg };
  }
  if (mode === 'relay') {
    if (cmdToken === '/next') return { kind: 'action', action: 'next', arg };
    if (cmdToken === '/cycle') return { kind: 'action', action: 'cycle', arg };
    if (cmdToken === '/note') return { kind: 'action', action: 'note', arg };
  }

  // Match registered workflow / local skill commands
  const matched = commands.find(
    (c) =>
      c.command.toLowerCase() === cmdToken &&
      (!c.modes || c.modes.includes(mode))
  );

  if (matched && matched.promptTemplate) {
    const expandedText = arg
      ? `${matched.promptTemplate}\n\n[사용자 요청]\n${arg}`
      : matched.promptTemplate;
    return {
      kind: 'prompt',
      command: matched,
      expandedText,
      ultraBoost: matched.ultraBoost,
    };
  }

  // Unknown slash command — pass straight through (lets native CLI slash commands run if supported)
  return { kind: 'plain', text: trimmed };
}

export function filterSlashCommands(
  query: string,
  commands: SlashCommandDef[],
  mode: SessionMode
): SlashCommandDef[] {
  const modeAllowed = commands.filter((c) => !c.modes || c.modes.includes(mode));
  const clean = query.trim().toLowerCase().replace(/^\/+/, '');
  if (!clean) return modeAllowed;
  return modeAllowed.filter(
    (c) =>
      c.command.toLowerCase().includes(clean) ||
      c.label.toLowerCase().includes(clean) ||
      c.description.toLowerCase().includes(clean) ||
      (c.source && c.source.toLowerCase().includes(clean))
  );
}
