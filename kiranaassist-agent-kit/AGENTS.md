# KiranaAssist — Shared Agent Instructions

These instructions apply to every coding assistant working in this repository, including Antigravity, OpenCode, and other tools that support `AGENTS.md`.

## 1. Start with repository discovery
- Read `README.md`, `package.json`, the app entry points, routing, styling configuration, and existing design tokens before proposing changes.
- Identify the actual framework, CSS system, component library, build commands, and test commands. Never assume them.
- Inspect existing components and patterns before creating replacements.
- If a required detail is unknown, state the uncertainty rather than inventing project facts.

## 2. Product and design direction
- Product: KiranaAssist, a retail/business management application.
- Preserve the established forest-green identity, including the existing primary color `#14532d`, unless the owner explicitly approves a brand change.
- Aim for a calm, trustworthy, polished retail-finance interface: clear hierarchy, restrained color, consistent spacing, legible data, and predictable interactions.
- Use the shared `typography-design` skill for typography and visual hierarchy tasks.
- Do not redesign unrelated screens or change the brand palette as a side effect of a typography task.

## 3. Engineering rules
- Reuse existing design tokens, components, utilities, and conventions.
- Avoid adding dependencies when existing project capabilities are sufficient.
- Keep changes focused and responsive; support narrow mobile screens as well as desktop.
- Preserve semantic HTML, keyboard access, visible focus states, and accessible contrast.
- Do not hardcode secrets, service-role keys, credentials, or private environment values.
- Treat authentication, authorization, Supabase Row Level Security (RLS), database policies, and user data boundaries as security-sensitive. Never weaken them to make UI work.
- Do not edit generated files or migrations unless the task explicitly requires it. Explain database/security implications before changing them.
- Do not remove existing behavior without explaining the impact.

## 4. Multi-agent and multi-tool coordination
- Treat this file as the shared source of project-wide guidance.
- Before delegating, give the other agent a bounded task, relevant file paths, constraints, and expected deliverable.
- Prefer parallel work only for independent tasks. Do not let multiple agents edit the same files simultaneously.
- The coordinating agent owns integration, conflict resolution, and final verification.
- Agents must report: files inspected, files changed, decisions made, checks run, and unresolved risks.
- Do not claim that another agent, tool, build, test, or deployment succeeded unless its result was actually observed.
- If tool-specific instructions conflict with this file, follow platform safety requirements and explain the conflict; otherwise preserve these project rules.

## 5. Safe implementation workflow
1. Inspect the current implementation and identify the smallest useful change.
2. Summarize the proposed change and files likely to be touched.
3. Implement only the approved scope.
4. Run the most relevant available lint, typecheck, tests, and build checks.
5. Review the diff for regressions, accessibility, responsiveness, and security.
6. Report exact verification results. Clearly label checks that could not be run.

## 6. Definition of done for UI work
- Typography and spacing are consistent with the design system.
- No unintended layout overflow at mobile and desktop widths.
- Interactive controls remain usable with keyboard and assistive technology.
- Existing application behavior and data permissions remain intact.
- Relevant checks pass, or failures and limitations are clearly reported.
