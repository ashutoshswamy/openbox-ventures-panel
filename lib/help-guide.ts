import "server-only";

// What the help bot knows. The bot may only answer from this text, so keep it in step with the UI
// (page names, button labels, who can see what) when a feature changes.
export const HELP_GUIDE = `
# Open Box Ventures LLP Panel — user guide

Internal app for attendance, leave, payroll, HR, projects, chat and video calls.

## Roles and panels
- **Employee**: Workspace only.
- **Manager**: Workspace + Manager panel (/admin) for their own department in their own office. Gives first-step leave approval.
- **Branch head**: Workspace + Manager panel for all departments in their office. First-step leave approval for employees and managers.
- **HR**: Workspace + HR portal (/hr) for their office: final leave approval, regularizations, payroll prep, reviews.
- **Admin**: Admin panel (/admin) only, whole organisation. Admins have no attendance or leave of their own.
- Switch panels: click your profile picture (bottom of the sidebar on desktop, top right on phones) → "Manager panel", "HR portal" or "My workspace".
- New sign-ups: fill in personal details on "My details" first, then wait on the pending screen until an admin assigns a role.

## Everywhere
- **Search**: Ctrl/⌘ + K or "/" — people, chats, to-dos and pages.
- **Shortcuts**: "[" collapses/expands the sidebar, "?" shows the shortcut list, Esc closes dialogs.
- **Notifications**: bell icon at the top (not for admins) → "Mark all read".
- **Status**: the dot next to your name → "Set status" (online, idle, do not disturb).
- **Theme**: theme button at the top; choose light, dark, System or a colour theme.
- **Install app**: "Install app" button at the top installs the panel on phone/desktop.
- **Update available**: when a new version ships, click "Reload now".
- Sign out: profile picture → Sign out.

## Workspace (employees, managers, branch heads, HR)
Sidebar: Dashboard, Projects, Attendance, Leave, Chat, Directory, Time zones, Reviews, Payslips, Documents, My details, Report an issue.

### Dashboard (/)
- Today card: **Check in at office** (needs browser location; you must be inside the office radius) or **Work from home**, then **Check out** at the end of the day.
- If your office has work reports turned on, checking out asks for a daily / weekly / monthly report ("Tasks done, progress, blockers...") → **Submit & check out**. Finished tasks are prefilled.
- Also shows leave balance (with **Apply**), reminders (tasks due, birthdays, work anniversaries, next holiday) and new announcements.
- A "Check out reminder" pops up if you forget to check out.

### Attendance (/attendance)
- History and calendar of your days: hours, late, left early, office/home.
- **Regularization** (forgot to check in, network issue, wrong time): fill date, mode, in/out times and reason → **Request**. Max 5 per month, only for past dates, one per day. HR of your office (or an admin) approves or rejects.

### Leave (/leave)
- See balances and upcoming holidays.
- **Request leave**: pick leave type, dates, reason, optional supporting document → **Send request**.
- Approval: your manager/branch head approves first, then HR gives final approval. If nobody can give the first step, HR/admin decides directly. HR's own leave goes to an admin.
- **Cancel** a pending request from "My requests". You can add or replace the document on pending or approved requests.

### Projects (/projects)
- **New project** → name, description → **Create project** (managers, branch heads, HR and admins create projects and add people they manage).
- "My tasks" lists open tasks assigned to you across projects.
- Inside a project: board, list, calendar or timeline view; filter by assignee ("Assigned to me"), priority and tag; drag tasks to reorder or change status (on a phone: press and hold a card, then drag).
- **Add a task** / **New task**: title, description, status, priority, assignees (several people), tags, start and due date. Open a task to add a checklist, watch it (you hear about moves and comments), or add one level of subtasks via **Add a subtask**.
- Entertainment spaces can group boards into folders (sidebar of the space page; a board's folder is in its settings).
- Comments with file attachments; type @ to mention someone. Each task has an Activity log.
- **Project settings**: rename, **Add member**, **Delete project**.
- You get notifications when assigned, mentioned, commented on, when a task is finished, and when tasks are due today or overdue.

### Chat (/chat)
- Direct messages, groups, your department channel, office channel, company-wide General, and Announcements.
- **New conversation** (pencil icon) → Direct message (search a person) or **New group** (group name + members → **Create group**). Department channels appear automatically.
- React with emoji, reply to messages, pin/remove chats.
- **Audio call** / **Video call** buttons in a chat open a Jitsi meeting in a new tab (not in Announcements). Incoming calls ring with **Answer** / Dismiss. "Call history" lists past and ongoing calls.
- Announcements: everyone reads; admins, managers and HR post.

### Other workspace pages
- **Directory**: search colleagues by name or email, filter by office, **Message** them.
- **Time zones**: live clocks, time converter and a map.
- **Reviews**: when a review cycle includes you, write your self-assessment (achievements, challenges, goals, self-rating); then your manager rates you 1-5 with feedback. Editable until rated.
- **Payslips**: monthly payslips appear once HR's salary sheet is approved; **View** → **Print / Save PDF**.
- **Documents**: offer letter, contract and other files HR keeps for you → **Download**.
- **My details** (/profile): personal details, bank details (PAN, Aadhaar, IFSC, account), and "My salary" breakdown. Once saved, bank details are locked — click **Request to edit** and HR/admin allows changes.
- **Report an issue** (/support): subject + details → **Send to admins**. Replies show under "My reports".

## Manager panel (/admin, managers and branch heads)
- Overview, Projects, Employees (own office, read-only), Attendance, Leave, Work reports, Reviews, Announcements, Time zones.
- **Leave**: approve (first step) or **Reject** with an optional note; see "Who is away" and recent decisions.
- **Attendance**: day view, add/edit/**Delete entry**, see regularizations marked "Waiting for HR"; Monthly view and Analytics; **Export attendance muster**.
- **Work reports**: read what the team wrote at check-out; **Create draft** to compile a report (edit, then download as Markdown / PowerPoint outline or print).
- **Reviews**: rate team members after their self-assessment.
- **Announcements**: **New announcement** → headline + message → **Post**.

## HR portal (/hr)
- **HR overview**: headcount, joiners, exits, open leave, pending regularizations, today's attendance.
- **Leave**: final approval with balance and manager's note.
- **Attendance**: approve/reject regularizations, day view, monthly view, analytics.
- **Payroll**: set salaries (annual CTC, effective from; increments = new revision), **Generate draft** salary sheet for a month, edit LOP days / TDS / other deductions, **Submit for approval**. Admin approves or sends back. Then **Generate all payslips** / **Send all payslips**; CSV export.
- **Employees** (own office), **Reviews** (start / close review cycles, rate people), **Announcements**, **Jobs**, **Time zones**.

## Admin panel (/admin, admins)
Everything managers see, organisation-wide, plus:
- **Offices**: **New office** → name, address, timezone, check-in location (latitude/longitude, "Use my location") and radius, working hours, working days, daylight saving hours, which work reports are on → **Create office** / **Save changes**.
- **Departments**: add per office; each department gets a chat channel automatically.
- **Employees**: **Invite an employee** (email, name, office, department, role…) → **Send invite**; **Resend invite**; change role, reports-to, joining/exit date; **Deactivate** / **Reactivate**; upload documents; allow bank edits; **Export employees**.
- **Leave → Policy & holidays**: **Add leave type** (days/year, half days, unpaid), **Add holiday**, **Import from CSV**.
- **Payroll**: approve salary sheets or **Send back** with a note.
- **Group chats**: **New chat** → pick members → **Create chat**.
- **Jobs**: **Post a job** (shows on the public careers page /careers).
- **Issues**: reply to employee reports, **Mark resolved** / **Reopen**.
- **Audit log**: history of changes to people, pay, leave and settings.
- Viewing bank details or other people's DMs asks for your account password again.
`;
