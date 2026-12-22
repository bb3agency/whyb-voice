# The working map

Made from all 21 lists on 22 Dec 2026. `TRACKER.md` holds every fault; this file says in what order to fix them, because one shared piece often causes the same fault on many screens.

## 1. Shared causes first

Rows were matched by the words in them, so a row can stand under two causes and a few may be missing: the tracker, not this table, decides when a fault is closed.

| Cause | Where the fix goes | Faults | Broken ones | Rows |
|---|---|---|---|---|
| Failed reads that name nothing and offer no Try again | ProblemNotice in `components/ui.tsx`, then `what` on each read | 93 | 3 | 01-8, 01-76, 02-1, 02-3, 03-3, 03-36, 04-6, 04-10, 04-147, 04-149, 05-9, 05-18, 05-19, 05-31, 05-32, 06-4, 06-9, 06-25, 06-26, 06-91, 07-18, 07-19, 07-67, 08-26, 08-57, 08-69, 09-6, 09-7, 09-64, 09-119, 10-16, 10-19, 10-33, 10-38, 10-83, 10-131, 10-132, 10-174, 11-24, 11-85, 11-115, 12-15, 12-17, 12-45, 13-8, 13-9, 13-10, 13-14, 13-18, 13-56, 13-60, 13-71, 14-24, 14-25, 14-27, 14-68, 14-119, 14-136, 14-143, 14-147, 15-110, 15-115, 15-172, 15-174, 16-2, 16-45, 16-70, 16-86, 17-4, 17-5, 17-89, 18-3, 18-5, 18-7, 18-8, 18-18, 18-117, 18-124, 19-3, 19-15, 19-28, 19-88, 19-90, 20-1, 20-2, 20-11, 20-12, 20-15, 20-23, 20-25, 20-56, 20-57, 20-72 |
| Typing lost when a drawer closes or a link is pressed | `console/drawer.tsx`, `useUnsavedGuard` | 16 | 4 | 01-1, 02-4, 04-45, 05-6, 05-7, 06-119, 13-1, 13-6, 13-27, 13-70, 15-73, 17-9, 18-4, 19-4, 20-13, 20-55 |
| Risky or permanent actions on one press | `ConfirmDialog`, or Undo in the toast | 34 | 3 | 01-14, 02-4, 05-3, 05-7, 05-33, 06-1, 07-15, 07-16, 07-88, 08-3, 10-35, 10-218, 11-11, 11-42, 11-71, 13-1, 13-6, 13-13, 13-17, 13-27, 13-32, 16-4, 16-5, 16-46, 16-47, 16-48, 17-12, 17-24, 17-46, 18-4, 18-11, 18-12, 18-24, 19-4 |
| Errors drawn off screen, or a button that does nothing | move focus and scroll to the first error; say what is missing | 38 | 7 | 01-38, 04-25, 04-31, 04-108, 04-129, 05-8, 07-19, 07-20, 07-30, 08-89, 09-2, 10-28, 10-29, 10-88, 11-107, 12-1, 12-11, 12-62, 13-6, 13-20, 13-102, 13-150, 14-1, 14-2, 15-8, 15-137, 16-62, 17-6, 17-27, 18-3, 18-158, 19-3, 19-33, 20-5, 20-11, 20-57, 21-3, 21-5 |
| Tables: columns cut, dropped on phones, or ragged | `console/dataTable.tsx` | 64 | 9 | 03-2, 03-18, 03-45, 07-1, 07-13, 07-23, 07-29, 07-57, 07-69, 07-73, 07-84, 07-89, 08-6, 08-7, 08-8, 08-9, 08-10, 08-11, 11-2, 11-20, 11-58, 11-60, 11-61, 11-99, 12-12, 12-42, 12-43, 12-61, 12-62, 13-48, 13-49, 13-65, 13-104, 13-106, 13-107, 13-116, 13-133, 13-156, 14-5, 14-84, 14-86, 14-87, 14-88, 15-3, 15-4, 15-7, 15-8, 15-9, 15-10, 15-11, 15-24, 15-25, 15-135, 15-136, 15-150, 15-152, 15-153, 17-21, 17-25, 17-77, 19-1, 19-2, 19-26, 19-75 |
| Large money breaking over lines | `Metric`, `formatINR`, `formatRupeeRateExact` | 21 | 3 | 03-7, 03-8, 03-28, 09-45, 12-2, 12-10, 12-37, 12-38, 15-1, 15-2, 15-13, 15-14, 15-15, 15-16, 15-27, 15-46, 16-15, 16-79, 16-82, 18-148, 19-94 |
| Words not centred, emphasis that does not show | font correction in `app/layout.tsx`; `font-medium` to `font-semibold` | 47 | 0 | 01-23, 01-36, 02-1, 02-5, 02-34, 04-95, 04-104, 04-137, 04-140, 04-149, 04-150, 05-107, 06-130, 07-56, 08-48, 08-126, 09-42, 09-80, 10-23, 10-82, 10-93, 10-107, 10-113, 10-128, 10-156, 10-197, 11-107, 12-26, 12-72, 12-73, 13-18, 13-50, 14-65, 14-137, 15-86, 15-87, 15-156, 15-169, 15-177, 16-13, 17-77, 17-98, 18-69, 18-129, 20-18, 20-56, 21-45 |
| Buttons and fields of unequal height; extra width in ActionButton | `ui.tsx` button sizes, `arc/feedback.tsx`, `FIELD` margin | 143 | 5 | 01-10, 01-33, 01-69, 01-81, 02-3, 02-6, 03-20, 03-21, 03-41, 04-32, 04-44, 04-48, 04-51, 04-70, 04-81, 04-88, 04-93, 04-101, 04-136, 04-138, 05-1, 05-18, 05-19, 05-20, 05-52, 05-90, 06-2, 06-3, 06-23, 06-26, 06-28, 06-39, 06-56, 06-59, 06-68, 06-70, 06-91, 06-105, 07-13, 07-34, 07-58, 07-59, 07-77, 07-79, 08-67, 08-81, 08-107, 09-6, 09-7, 09-8, 09-11, 09-36, 09-55, 09-58, 09-72, 09-110, 09-119, 10-3, 10-10, 10-13, 10-22, 10-25, 10-37, 10-107, 10-152, 10-165, 10-170, 10-174, 10-177, 10-214, 11-2, 11-32, 11-84, 11-85, 12-22, 12-23, 12-25, 12-29, 12-45, 12-49, 12-86, 13-2, 13-10, 13-14, 13-15, 13-17, 13-32, 13-40, 13-42, 13-45, 13-47, 13-71, 13-72, 13-82, 13-92, 13-94, 13-98, 13-145, 14-86, 14-99, 14-100, 14-109, 15-5, 15-7, 15-91, 15-104, 15-115, 15-121, 15-123, 15-125, 15-126, 16-21, 16-26, 16-42, 16-57, 16-86, 17-6, 17-14, 17-16, 17-28, 17-29, 17-38, 17-62, 17-91, 18-27, 18-42, 18-105, 18-109, 18-117, 19-28, 19-29, 19-43, 19-76, 20-2, 20-20, 20-28, 20-31, 20-37, 20-41, 20-53, 20-61, 20-63, 21-44 |
| Drawers and step flows: header, foot, error place | `console/drawer.tsx`, `console/stepFlow.tsx` | 49 | 3 | 01-35, 02-4, 02-34, 04-46, 04-49, 04-50, 04-129, 04-130, 04-132, 05-97, 08-28, 08-87, 08-88, 08-90, 09-58, 09-60, 09-115, 10-28, 10-32, 10-150, 10-151, 10-152, 10-153, 10-169, 10-172, 10-173, 11-3, 11-38, 11-39, 11-40, 11-41, 11-42, 11-45, 11-78, 11-80, 11-82, 12-13, 13-33, 13-36, 13-130, 13-141, 14-101, 14-106, 15-93, 17-7, 17-8, 17-45, 18-1, 18-16 |
| Open tab or section not scrolled into view | `interior/tabs`, `SettingsLayout`, sidebar | 9 | 1 | 01-17, 02-5, 02-34, 06-7, 09-2, 16-9, 16-55, 16-56, 18-17 |
| Label and value rows | `console/settingRow.tsx` | 30 | 0 | 01-10, 05-80, 05-81, 05-96, 05-97, 10-96, 10-107, 10-111, 10-167, 10-189, 10-192, 10-213, 11-78, 11-79, 13-3, 13-5, 13-28, 15-18, 15-106, 15-154, 16-11, 16-12, 16-28, 16-35, 16-60, 16-68, 16-81, 20-19, 20-74, 20-75 |
| Folds with different looks and spacing | `FoldPanel`, `Disclosure` | 48 | 0 | 02-34, 04-92, 05-73, 05-74, 05-79, 06-38, 06-39, 06-40, 06-41, 06-42, 06-43, 06-63, 08-94, 08-100, 10-95, 10-144, 11-113, 12-56, 12-57, 13-86, 13-90, 13-99, 13-158, 14-130, 14-131, 14-132, 14-143, 15-129, 15-130, 15-131, 15-132, 15-133, 15-152, 15-153, 15-157, 15-158, 16-18, 16-31, 16-65, 16-95, 17-31, 17-35, 18-66, 18-67, 18-68, 18-131, 19-30, 19-63 |
| Tick boxes and round choices by hand | one kit piece | 36 | 0 | 02-9, 02-10, 04-96, 04-117, 04-148, 05-27, 05-28, 06-21, 06-116, 07-23, 07-69, 08-11, 08-38, 08-39, 08-64, 08-66, 08-92, 10-4, 10-43, 10-68, 10-69, 11-36, 13-11, 15-108, 15-111, 15-116, 15-145, 15-177, 16-23, 16-89, 18-149, 18-178, 19-44, 20-40, 20-41, 21-22 |
| Grey bands over tables | `ScrollRegion`, `scroll-shadow-x` | 10 | 2 | 01-9, 05-64, 12-65, 12-74, 14-10, 16-53, 21-1, 21-2, 21-56, 21-90 |
| Dates without a year | `formatIST` | 15 | 0 | 07-95, 08-104, 11-105, 12-7, 12-8, 12-80, 13-117, 14-94, 14-110, 15-33, 15-34, 15-35, 15-36, 16-66, 17-26 |
| Telugu and Hindi outside our font | `font-sans` on the two app frames | 3 | 0 | 19-6, 19-7, 19-8 |
| Small touch targets | 44px under a coarse pointer | 72 | 0 | 01-6, 01-7, 01-10, 01-11, 01-13, 01-37, 01-45, 01-54, 02-10, 02-30, 04-4, 04-58, 04-106, 04-118, 04-146, 05-18, 05-108, 06-12, 06-29, 06-47, 06-50, 06-69, 06-107, 07-38, 07-99, 08-112, 09-7, 09-14, 09-40, 09-42, 09-47, 09-72, 09-99, 10-8, 10-54, 10-56, 10-80, 10-87, 10-109, 10-187, 10-193, 10-203, 10-209, 11-36, 11-79, 11-112, 12-23, 12-49, 13-49, 13-76, 13-78, 13-133, 14-15, 14-30, 14-151, 15-48, 15-132, 15-145, 15-163, 16-8, 16-95, 17-35, 17-42, 18-28, 18-118, 18-134, 18-182, 19-62, 20-19, 20-68, 21-41, 21-80 |

639 of 2485 faults are under at least one shared cause.

## 2. Then screen by screen

Client, admin, sign-in, public site. Within a screen: A, then B, then C.
## 3. Waiting for the founder

Nothing here is changed without an answer.

1. Staff see the cost per goal and rupees per call on Improve and Latest calls, while Billing hides spending from them (03, "Not ours to change").
2. Closing an account: "This cannot be cancelled" stands beside a button that does cancel it (17-2). The words are a risky-action warning.
3. Public claims that disagree with each other or with the product (21, the rows on claims): languages, when answers go live, the calculator's sentence, "makes no request", "no client in production".
4. New agent, "How this works", says AI and recording notices are switched on per agent. Since D-1021 it is one switch for the account (04, "Not ours to change").

Answered: the logo stays in the top bar (22 Dec 2026). The balance moves to the sidebar.

## 4. What the first round could not see

Each list ends with its own "Not checked". The one hole common to all 21: the sample API refused every save, so no screen was seen after a save that worked.
`x-ui-scenario: paying+saves` now answers every write with a made-up success, and a second round looks at those states (`30-*` files).

Nobody has checked, and this machine cannot: a real phone, Safari, a screen reader, real payments, real calls, real sign-ins with other companies, and sound.
