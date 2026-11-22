# KiranaAssist Agent Kit

This kit provides a shared typography skill, project instructions, and UI-designer agent profiles for Antigravity and OpenCode.

## Install
Extract/copy the contents of this archive into the root of the KiranaAssist repository, preserving the folder structure. Merge with existing files; do not overwrite a useful existing `AGENTS.md` without reviewing it first.

## Shared skill
The canonical skill is:

`.agents/skills/typography-design/SKILL.md`

Antigravity discovers workspace skills under `.agents/skills/`. OpenCode also discovers compatible skills under `.agents/skills/`, so one copy is enough.

Invoke it explicitly:
- Antigravity: `/typography-design`
- OpenCode: `@typography-design`

Both tools can also select it automatically when the task matches its description.

## Project instructions
`AGENTS.md` is the portable project-wide instruction file. OpenCode documents it as its persistent project guidance file; Antigravity also discovers `AGENTS.md` at the workspace/repository level.

## UI designer agents
- Antigravity profile: `.agents/agents/ui-designer.md`
- OpenCode profile: `.opencode/agents/ui-designer.md`

OpenCode agent invocation: ask the primary agent to use `ui-designer` for the UI task. Antigravity custom agent availability depends on the installed Antigravity surface/version and its agent customization UI.

## Important
This is a starter kit, not a completed audit of the current repository. The instructions deliberately require the agent to inspect the actual app framework, CSS system, scripts, and existing design tokens before implementation. Review and merge the root `AGENTS.md` with any existing project instructions.
