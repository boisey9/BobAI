# Mobile Control Center

December 21–22, 2026 · Mobile Web dashboard · Private Safari review complete

## Why this changed

At a 402 × 874 viewport the first suggested task started 958 CSS pixels below the dashboard top. The phone sidebar hid Sign out, and the section links extended off the right edge in a scrolling strip. Testing used the same partial synthetic manufacturing scenario before and after on GitHub main 5efe8433372ac164f961702d994b04f8069f0162.

## Changes

- [Daily navigation](../../Web/components/daily-navigation.tsx) keeps Today, Tasks, Approvals and Chat in a sticky header through 880 CSS pixels. The native disclosure holds other destinations, permitted Workbench links, New project and the existing sign-out form. Escape and outside focus dismiss the menu. A no-script layout lets anchor navigation move past the open menu.
- The [dashboard](../../Web/components/dashboard-workspace.tsx) retains Core status, active project and source limitations. The [Today panel](../../Web/components/today-summary.tsx) moves ahead of technical metadata visually on compact screens. The desktop sidebar and section links stay available above 880 pixels.
- [Global mobile styles](../../Web/app/globals.css) and [daily workspace controls](../../Web/components/daily-workspace.module.css) give forms and navigation more room, allow wrapping and preserve anchor offsets. [Approval and access styles](../../Web/components/control-center-v2.module.css) stack decision actions on small displays. The account, sign-in, project creation and chat forms share sizing improvements.

This change preserves API contracts, permissions, sign-in, approval rules, storage and the native iPhone app. Tests used fictional records.

## Local verification

1. The Web type check and optimized build passed. The daily workspace and local approval fallback suites passed 15/15, including no-JavaScript approval and receipt handling with synthetic services.
2. Chrome and WebKit ran the loopback review with six compact widths from 320 to 880 pixels and desktop navigation at 1440. The mobile checks covered task priority, filtering, unsaved draft retention across jumps, menu dismissal, navigating to Connections, switching projects and checking the new project's tasks and Chat destination. Both passed connected, offline, inference unchecked, inference failed and partial cases.
3. At 402 pixels in Chrome, the first suggested task starts at 493 pixels. In the default partial snapshot, the number of visible dashboard controls shorter than 44 pixels fell from 46 to zero. The five compact Chrome measurements and two desktop widths showed no page overflow.
4. Earlier checks identified a late smooth scroll, a competing Connections offset and short WebKit select controls. These were corrected. A quick WebKit departure during a project switch logged two aborted task reads. The final check explicitly awaited the new list and verified the switched project before navigating again. Rapid navigation during an outstanding read remains unqualified.

## Private mobile review

The December 22 preview bundled the six reviewed Web files with fictional projects and an in-memory task adapter. It had no live service or owner actions. Its HTML, stylesheet, script and hosting configuration matched the tested artifacts. Signed-out requests for the page and assets redirected to Vercel sign-in. The preview adapter and its data are excluded from this source change.

An early preview wrapper recreated the task form when a filter changed and the user navigated between sections. Keeping the form mounted for the selected project corrected the issue in the wrapper. Chrome and WebKit repeated the navigation, draft, project selection and scenario checks. The browser checks also verified a temporary save, reset on reload and disabled owner and chat actions.

In Safari on a physical iPhone 17 Pro the reviewer confirmed the following.

- Today, Tasks, Approvals and Connections were readable in portrait without sideways scrolling or obscured headings.
- The keyboard allowed comfortable entry. A draft survived switching filters, navigating to Approvals and back, and rotating through landscape to use the Connections menu.
- Saving a fictional task showed the preview-only confirmation. A Safari reload cleared the sample.

## Release boundary

The Core and Web Vercel project configurations disable automatic Git deployments for `codex/control-center-mobile-preview` and retain the existing hold on `main`. A merge publishes source only. A separate release is required to update Production. Live owner workflows and authenticated task writes were outside this preview. For a source rollback, revert the mobile change through the normal review process while preserving deployment holds.
