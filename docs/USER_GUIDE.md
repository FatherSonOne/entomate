# Entomate User's Guide

**Version**: 1.0.0  
**Last Updated**: November 29, 2026

> This file is generated from the in-app guide (`/guide`). Edit `frontend/src/components/UsersGuide/guideData.js`, then run `node scripts/build-user-guide-md.mjs` in `frontend/`.

---

## Table of Contents


**Start**

1. [Introduction](#1-introduction)
2. [Getting Started](#2-getting-started)
3. [Workspaces & Teams](#3-workspaces--teams)
4. [Billing & Plans](#4-billing--plans)

**Meetings**

5. [Today](#5-today)
6. [Meetings](#6-meetings)
7. [Live rooms](#7-live-rooms)
8. [Meeting Details](#8-meeting-details)
9. [Recording playback, mixes & clips](#9-recording-playback-mixes--clips)
10. [Upcoming meetings](#10-upcoming-meetings)
11. [Meeting Intelligence Profiles](#11-meeting-intelligence-profiles)

**Work**

12. [Tasks](#12-tasks)
13. [Projects](#13-projects)

**Follow-through**

14. [Automations](#14-automations)
15. [Insights](#15-insights)

**Tools**

16. [Search](#16-search)
17. [Ask Entomate](#17-ask-entomate)
18. [Ecosystem Integration](#18-ecosystem-integration)

**Settings & help**

19. [Settings](#19-settings)
20. [Keyboard Shortcuts](#20-keyboard-shortcuts)
21. [Troubleshooting](#21-troubleshooting)
22. [What's new](#22-whats-new)

---

## 1. Introduction

What Entomate is and how it helps your team turn meetings into action.

1. Entomate is an AI-powered meeting intelligence platform.
2. It records and transcribes meetings, then extracts action items, priorities, and follow-ups automatically.
3. AI agents learn from your feedback over time to improve suggestions.
4. Use automations to send meeting outcomes to your tools.

### Key Concepts

The core building blocks of Entomate.

1. Meetings: Recorded sessions with AI-generated transcripts, summaries, and sentiment analysis.
2. Action Items: Tasks automatically extracted from meetings, with AI-suggested assignments and deadlines.
3. Automations: Recipes that run after a meeting, on a schedule or from a webhook.
4. Meeting agents: Set the owner, priority and due date of each action item, and say why.

### Who Is It For?

1. Teams who want to spend less time on meeting notes and more time executing.
2. Managers who need visibility into action items and follow-ups across meetings.
3. Teams tracking project progress across many meetings.

**Tip:** Press ⌘K for the palette: search, ask, or jump to any page.

**Tip:** The rail groups modules the way you work: Meetings, Work, Follow-through, Tools.

---

## 2. Getting Started

Create your account, sign in, set up your workspace, and find your way around.

1. Open Entomate and choose Continue with Google, or sign in with your email and password.
2. New here? Choose Create account, enter your name, email and a password, then follow the link we email you.
3. Forgot your password? Press Forgot password? and we email you a link to set a new one. If you signed up with Google there is no password: use Continue with Google.
4. The first time, you name your workspace. If a teammate invited you, accept the invite instead.
5. Once your workspace is ready, you land on Today.

### Navigating the App

The rail on the left has six numbered modules, then Tools.

1. Meetings: 01 Today, 02 Meetings. Your calendar is the Upcoming tab in Meetings.
2. Work: 03 Tasks, 04 Projects.
3. Follow-through: 05 Automations, 06 Insights.
4. Tools: Search, Bot (owners and admins), User Guide. Press ⌘/ for Ask Entomate.
5. Settings (00) and your profile are in the toolbar above the page.
6. On phone the rail becomes a dock along the bottom, with the record key in the middle.

> **Note:** Press ⌘K (Ctrl+K on Windows) to open the palette from anywhere.

**Tip:** The browser tab shows the module number and name, for example 03 Tasks.

**Tip:** Switch Light and Dark in the toolbar, or choose System in Settings › Appearance.

---

## 3. Workspaces & Teams

Create your workspace, invite your team, set roles, and archive or delete a workspace.

1. After your first sign-in, give your workspace a name and press Create workspace. It starts on the Free plan.
2. Invite people from Settings › Workspace › People & access. They see an Invite waiting card when they sign in.
3. Each member is an Owner, Admin or Member. Owners and admins can send the bot, change retention and consent, and manage billing.

### Accepting an Invitation

1. Sign in with the email the invite was sent to.
2. Press Accept and join on the Invite waiting card.
3. You land on Today inside the team’s workspace.

### Archiving & Deleting

Archive first, with a 30-day window to change your mind.

1. Owners and admins can archive the workspace in Settings › Workspace › General.
2. Members lose access at once and open invitations stop working.
3. A recovery screen shows the days left. Restore it, delete it for good, or start fresh.
4. Deleting for good asks you to type the workspace name to confirm.

**Tip:** Your own account is never deleted with a workspace.

**Tip:** You can restore an archived workspace any time in the 30 days.

---

## 4. Billing & Plans

Your plan, its bot hours, and invoices.

1. Open Settings › Workspace › Plan & billing to see your plan, usage and invoices.
2. Every new workspace starts on Free, which includes 2 bot hours a month.
3. Paid plans add more bot hours: Solo has 15 a month and Team has 75, shared by the workspace.
4. When the bot hours run out, the bot will not join until they reset at the start of the next period, or you upgrade.

**Tip:** Recording in your own browser does not use bot hours.

**Tip:** Only owners and admins can change the plan.

---

## 5. Today

Where you land: the live call or next meeting, open action items, agent calls, this week’s decisions and today’s schedule.

1. Open 01 Today from the rail. It is where you land after sign-in.
2. The top shows the meeting being recorded now, or a countdown to your next calendar meeting with Send a bot and Record here. With neither, it shows your latest meeting’s summary.
3. Beside it: meetings this week, items due today (and how many are overdue), and agent calls today.
4. Press New recording to record in this browser, Ask Entomate to ask a question, or Briefings for meeting prep written by the agents.

### Briefings

1. Open Briefings on Today to see meeting preparation, deal risk alerts, and action item tracking.
2. Choose Customize to select what appears and set the time horizon. Apply your choices with Save preferences.
3. Expand an action item on Today to read the reason for its suggested owner, deadline or priority.

### From last time

1. Under the top row, Entomate lists what is still open from earlier meetings with the same people as your next meeting, or your latest one when no calendar is connected.
2. It shows how many items are still open and how many were done since.

### Action items

1. Open action items from your meetings, grouped by when they are due.
2. Tick the box to mark one done. Click the row to open its meeting.
3. An amber line or an AI % tag means an agent set the owner, due date or priority.
4. Press All work to open Tasks.

### Agents

1. The latest calls the meeting agents made, and whether each was applied or needs your OK.
2. When the agents have learned patterns from your overrides, a Learning row asks you to Review them.

### Decided this week

1. Every decision recorded since Monday, with the meeting it came from.
2. Press the ▶ timecode to hear the moment it was decided.

### Schedule

1. Today’s calendar events and recorded meetings in time order, with a Now line.
2. No calendar yet? Press Connect calendar.

**Tip:** On Today, press R to refresh, N for a new recording, T for Tasks and ? for these keys.

**Tip:** For the weeks ahead, open Meetings › Upcoming.

---

## 6. Meetings

Start a recording or live room, review saved meetings, and manage upcoming calls from Meetings.

1. Open Meetings from the rail. Start gives you Record, Send or schedule bot, and recent meetings. More ways holds Recording options, Add an audio file and Start live room.
2. Open Meeting workspace to search and filter saved meetings. Select a row to preview it, then open the full meeting.
3. Open Upcoming to see your connected calendar and control where the bot joins.

### Recording in this browser

1. On Meetings › Start, choose More ways › Recording options. Enter a meeting title and choose what to record.
2. Use your microphone for an in-person meeting or share a browser tab with audio for an online call. You can include your microphone with tab audio and save separate source tracks.
3. Get everyone’s consent, then choose Start recording. During capture you can pause, resume, or pop out the recorder while you navigate.
4. Choose Stop recording and wait for the remaining audio to save. Open the saved meeting for processing status, minutes, and transcript.

> **Note:** Optional browser captions show a live preview. Entomate builds the saved transcript from recorded audio.

### Using an audio file

1. For a call recorded somewhere else, choose Meetings › Start › More ways › Add an audio file. Pick the file, set when the meeting started, and choose Add meeting.
2. To swap the audio of a meeting recorded in this browser, open it and choose More actions › Replace audio with a file. Entomate writes a new transcript, summary and decisions. Tasks, notes and the follow-up email stay.
3. Keep the page open until the file has been sent. MP3, M4A, WAV, OGG and WebM files up to 400 MB work.

### Check and adjust your microphone

1. In Recording options, open Microphone setup. Choose your input and a microphone mode. Use Noise reduction or Strong noise reduction where available. Original mic turns noise reduction off.
2. Run a mic check and play the sample back. The level verdict helps you spot quiet or clipped audio. If a comparison is available, switch between Before and After noise reduction.
3. Use Auto mic level to help control uneven levels and peaks. If an input disconnects, check the source meter and choose an available microphone.
4. If the recorder flags possible speaker echo, use headphones or lower speaker volume. You can revisit the flagged interval in the saved recording.

> **Note:** The mic check stays on your device.

### Sending the bot

1. Choose Send a bot, paste the Google Meet, Zoom or Teams link, and confirm consent. You can choose an intelligence profile before sending.
2. The bot joins, records and leaves when the call ends. The meeting then shows here like any other.
3. To have it join on its own, turn on auto-join (see Upcoming meetings).

> **Note:** Only owners and admins can send the bot.

### Select, export and delete

1. Press Select, then pick meetings or Select all.
2. Export downloads the picked meetings as a Markdown file.
3. Delete removes them. You have 8 seconds to press Undo.
4. Each row’s menu also has Open meeting, Share recap and Delete.

### Speaker names

Recordings label voices "Speaker 1", "Speaker 2". Entomate puts real names on them where the transcript shows who spoke.

1. After a recording, a speaker is renamed automatically only when the evidence is strong, for example they say "I'm Priya" or are handed over to by name more than once.
2. Weaker guesses appear under Speakers with the words that suggest them. Press Use name to accept, or dismiss them.
3. On older meetings press Suggest names to get guesses. You can always rename a speaker by hand.
4. A rename also updates the attendee list and the owner of any action item given to that speaker.

### Summaries by meeting type

Each summary is written for the kind of meeting it was.

1. Entomate picks a type from the title: Stand-up, 1:1, Sales call, Client review, Interview, Planning, or General. A meeting with exactly two people counts as a 1:1.
2. Typed meetings get extra sections, e.g. a 1:1 shows Wins, Blockers and concerns, Feedback given, Growth and goals.
3. To change it, open the meeting, open More actions and pick a type under Rewrite the summary as.

**Tip:** The bot transcribes most languages, and switches when people do.

**Tip:** Your microphone choice is remembered. Change it in Settings › Recording.

---

## 7. Live rooms

Host a call inside Entomate and invite guests by link. Choose whether to save minutes and record participant audio.

1. Open Meetings › Start › More ways › Start live room. Enter a meeting title and choose audio-only mode if you want it.
2. Turn on Transcribe the call and save minutes or Enable participant audio recording as needed, then choose Create room.
3. Choose Copy guest link and share it with attendees.
4. Check your mic and camera before entering. When participant audio recording is enabled, choose Start audio recording after everyone is ready.
5. When you finish, stop recording and choose End room › End room for everyone. Open the saved meeting when it is ready.

### Join from a guest link

1. Open the link in your browser and enter your display name.
2. Check your microphone and camera. Accept the applicable transcription or recording prompts, then choose Join room.

### Review the conversation while it happens

1. In a room with transcription enabled, the host can review Summary so far, decisions, and suggested tasks as transcript evidence becomes available.
2. Open a timecode to check the supporting transcript. Approve a suggested task to create it in the workspace.

### Save participant audio

1. Participant recording supports up to three people. When cloud recording is available for an audio-only room, it can continue if the host disconnects.
2. For rooms recorded by the host browser, keep the room open until audio saves. Check the processing status before opening the recap.
3. For cloud recording, the host can use Pop out recording and retry processing when the recovery option appears.

---

## 8. Meeting Details

One meeting: its minutes, transcript, notes and action items, with the recording on a tape you can scrub.

1. Open a meeting from Meetings, Today or Search.
2. Select Minutes for the summary, key points, decisions and action items. Prev and Next jump between marked moments.
3. Open Transcript & recording to inspect speakers, follow the transcript, and play saved audio. Select a timecode to jump to that moment.
4. Use Notes to capture an observation. Your notes are private unless you share them.

### Editing

1. Press Edit on the summary or key points (one key point per line), then Save.
2. To rename the meeting, open More actions › Rename.

### Repair the transcript and speaker labels

1. For a missing or incomplete transcript, open More actions › Rebuild transcript from audio when saved audio is available.
2. Wait for the rebuild to finish. Review the new transcript and speaker labels before exporting again.
3. Use the speaker controls to rename or clean up labels after checking the relevant lines.

### Ask this meeting

1. Type a question under Ask this meeting, for example "What did we decide about the timeline?"
2. The answer comes from this meeting’s transcript.

### From earlier meetings

1. If you met the same people before, From earlier meetings lists what is still open from those meetings, and what got done.

### Follow-up email

1. Open the Follow-up tab. When the minutes are ready, Entomate drafts an email to the people who were there: an opening line, what was decided, who is on what, and the next meeting with the same people.
2. People come from the calendar invite, the bot’s invitees and the owners of action items. Remove anyone with ×, or type an email to add one.
3. Click the subject, the opening or the sign-off to change them. The amber line marks the opening Entomate wrote.
4. Sending: the agent sends it 2 hours after the meeting ends. Press Edit to fix any word, name or date first; editing holds it for you. A follow-up that already went out can be edited and sent again as a corrected version; press Stop to keep it from going out. Send now sends it at once.
5. Replies go to you, and Send me a copy puts a copy in your inbox. Private notes are never included.
6. To stop follow-ups going out on their own, turn off Send on their own in the Follow-up tab.

### Export or share the recap

1. Press Export to download the recap or transcript as a PDF or Word document.
2. Press Share recap, then Create link, to give anyone a read-only page of the minutes. The transcript stays off it unless you include it, and Turn off link ends access.
3. Share recap also posts to a chat channel. Email the people who were there opens the Follow-up tab.
4. Send to CRM pushes the action items to Logos Vision.
5. More actions › Add to calendar puts the meeting and its summary on your Google Calendar.

### Talk time

1. Talk time shows each person’s share of the talking, worked out from the transcript. It appears once two or more voices are told apart: beside the minutes on desktop, under them on phone.

### Action items

1. Tick an item to mark it done. It is done on Tasks too.
2. An amber line shows an agent’s call on the owner, due date or priority, with its reason.

### Intelligence profile

1. Select Intelligence profile in Minutes, or More actions › Intelligence profile, to choose how the meeting is analyzed.

> **Note:** See Meeting Intelligence Profiles for the built-in profiles.

**Tip:** Clip a decision or transcript line to keep it in your Notes on Search.

---

## 9. Recording playback, mixes & clips

Listen to the recorded conversation and review when people spoke, when audio dropped, and what each source captured.

1. Open a saved meeting and choose Transcript & recording. Press Play or scrub the waveform to review an exact moment.
2. Use Speaker colors to see speaker turns when the transcript provides them. Select a gap or possible echo marker to hear that interval.
3. For browser recordings that saved separate tracks, switch between Combined, Microphone and Tab audio in the player.
4. For a supported cloud room recap, use the participant timeline to see join and leave markers on a shared clock. Solo, mute or change a track’s volume, or download the aligned tracks as a ZIP.

### Build an adjusted recap mix

1. In a supported cloud recording, open Audio tools, then Recap mixer. Make manual volume changes or choose Balance voices.
2. Switch between Original Combined and the adjusted preview to hear the difference.
3. Choose Save adjusted mix. Download the saved mix when you need a copy.

> **Note:** The original recording remains available.

### Save a private clip

1. In a supported cloud recording, open Audio tools, then use Recap clips to set a start and end time or select a range on the waveform.
2. Choose Preview clip, then give it a name and save it.
3. Select the saved clip to copy its link or download it from an available audio source. Link recipients need access to the meeting.

---

## 10. Upcoming meetings

Your calendar for the next 60 days, and which meetings the bot will join. Replaces the old Calendar page.

1. Open Meetings and choose Upcoming.
2. Connect Google Calendar if you have not. Entomate reads your primary calendar and never changes your events.
3. Meetings are listed by day. Each says what the bot will do, Bot joins or No bot, and why.
4. Press Skip on a meeting to keep the bot out, or Join to send it to one auto-join would skip. Press it again to undo.
5. Click a meeting to see its people, what is still open from last time, and a link to it in Google Calendar.

### Month calendar

1. The small calendar beside the list shows a dot for each meeting: filled when the bot joins, hollow when it does not.
2. Click a day to jump the list there. Page months to look further ahead.
3. On phone a week strip sits above the list instead.

### Week view

1. On desktop, switch Agenda to Week for seven days on a time grid.

### Auto-join

1. Turn auto-join on in Settings › Recording, or from the note on Upcoming.
2. Choose which meetings: the ones you organise, or every meeting with a video link.
3. Entomate checks your calendar every 10 minutes and books the bot ahead of each meeting.
4. With auto-join off, the bot only goes where you send it.
5. The host has to let the bot in. Open a meeting and press Get the message for a short note you can send them beforehand.
6. If the bot waits in the lobby for more than two minutes, press Record here instead to record on this device.

> **Note:** Only owners and admins can send the bot or turn on auto-join.

**Tip:** To create or edit events, use Google Calendar. Changes show up here.

---

## 11. Meeting Intelligence Profiles

Profiles that shape how a meeting is analysed, summarised and followed up.

1. Before a bot meeting, select Intelligence profile in Upcoming or Send the bot to set the focus for the first summary.
2. On a saved meeting, select Intelligence profile in Minutes or in the More actions menu.
3. Choose a profile to see what Entomate will look for in the transcript.
4. Fill in any profile details, such as a grant name or deal stage, then save.
5. To update existing minutes, select Rewrite summary. Existing action items are kept.

### Built-in profiles

1. Grant Specialist: grant reviews and compliance.
2. Sales Discovery: pain points, budget signals and next steps.
3. Client Check-In: relationship health and satisfaction.
4. Board Meeting: governance decisions and direction.
5. Internal Standup: progress and blockers.
6. Strategic Planning: long-term goals and the roadmap.
7. Vendor Negotiation: terms, pricing and commitments.

### How suggestions work

1. Entomate checks the meeting title and description against the profiles’ matching rules.
2. The best match is marked Suggested when a rule matches.
3. You can always choose a different profile.

**Tip:** Profiles are different from summary types: the type sets the summary’s sections, the profile sets what the analysis looks for.

---

## 12. Tasks

One work list for your tasks and the action items from meetings, grouped by when they are due.

1. Open 03 Tasks from the rail, or Tasks in the dock on phone.
2. Items are grouped Overdue, Due today, Next 7 days, Later, No date and Done.
3. Tick the box to complete an item. Reopen it from Done if needed. A meeting action item updates in its meeting and connected apps where sync is configured.
4. Click a row to open it in the inspector. Below 1200px and on phone it opens as a drawer.
5. Press N for a new task and / to search the list.

### The inspector

1. Set the status: Open, Doing, Review, Blocked or Done.
2. Change owner, due date, priority, project and tags.
3. Press ▶ on the source meeting to hear the moment the task came from.
4. Read the agent’s call: who, when and why, with its confidence.
5. Add subtasks at the bottom.

> **Note:** Amber means an agent made the call. Override it and the agent learns from you.

### Lanes

1. Switch to Lanes to see five status lanes.
2. Drag a task between lanes on desktop.
3. On phone, lanes are the default view and turn into tabs.

### Select and bulk changes

1. Press Select. The boxes turn into round pickers.
2. Pick items, then Mark done, In progress, Blocked or Delete.
3. Delete skips action items, because they belong to their meeting.

### Filter and sort

1. Show Open, From meetings, Done or All.
2. Filter · sort opens a drawer with sort order and tags.
3. The view lives in the link, so you can share a filtered list.

**Tip:** The box completes and the row opens. Neither does the other’s job.

**Tip:** A task made from a meeting remembers the moment it came from.

---

## 13. Projects

Which project is slipping and what needs you. Projects gather tasks and the action items of their linked meetings.

1. Open 04 Projects from the rail.
2. Deadlines shows exact dates and days remaining or overdue for active and planning projects. Select a row to open the project. Expand No end date to find projects without a deadline.
3. The table lists projects with their progress and how many items are late. Filter by Active, Planning, Done or All, or search.
4. Needs you lists late items for the projects on the current page.
5. Press New project, give it a name, and optionally a description, dates and tags.

### A project

1. Open items lists its tasks and the action items from its meetings. Switch List and Lanes.
2. Open a meeting action item and choose Edit action item to correct the original commitment in Projects, Tasks, and its meeting.
3. Add task adds one straight to the project.
4. Who owes what shows the open items per owner.
5. The project timeline shows elapsed calendar days separately from completed work items.
6. The shared project brief keeps the outcome, scope, success criteria, lead, and resource links with the project. Project owners and workspace admins can edit it.
7. Link meetings to bring in their action items and decisions. Unlink removes them.
8. Edit project changes name, status, dates and deal value. Delete project is in the same place.

### Milestones and status updates

1. In a project, choose Add milestone and enter a name, date and optional owner. Mark it complete when finished.
2. Use Post update to log project health and a short note for your team.
3. Use the milestone name as the anchor for a before-and-after comparison in Search › Ask.

**Tip:** Counts include the action items of each linked meeting, not only tasks you added.

---

## 14. Automations

Recipes that run after a meeting, on a schedule or from a webhook. Workflows and meeting agents live here now.

1. Open 05 Automations from the rail.
2. Automations are grouped: After a meeting, and On a schedule or webhook.
3. Use the toggle on a row to turn it on or off.
4. Press New automation and pick a recipe. It turns on as soon as you add it.
5. Click a row to rename it, see its runs, open it in the builder or delete it.

### The builder

A full-screen visual editor for the steps of an automation.

1. Press Open in builder, or choose Build from scratch from the ⋯ menu.
2. Drag steps onto the canvas and connect them.
3. Use Test (dry run) to check what it would do before turning it on.
4. Version history lets you roll back to an earlier version.

> **Note:** Always run Test before you turn an automation on.

### Meeting agents

1. Assignment, priority, deadline and follow-up agents run on every meeting.
2. Turn each one on or off in Settings › Meeting agents, and set the confidence they need before applying a change.
3. Every call shows its reason and confidence on the action item.
4. The Meeting agents list on the right of Automations links to those settings.

### Recent runs

1. Recent runs on the right lists the latest runs with their result.
2. A row whose last run failed says so in red.

**Tip:** Workflows and AI Agents used to be separate pages. Both old links bring you here.

---

## 15. Insights

Is what you agree in meetings getting done, and who is behind? Follow-through, who owes what, weekly trend, agent calls and every export in one place.

1. Open Insights from the sidebar (Follow-through group).
2. Pick a period in the title: 7, 30 or 90 days.
3. Read follow-through on the display: the share of action items that fell due in the period and were done by their due date. The bars show the last six weeks (crimson is under 70%).
4. Click an owner in Who owes what to see their open and late items, with a link to the meeting each came from.
5. Press Export (or a PDF / CSV key in the side column) to download a report.

### Readouts

1. Meetings captured and the decisions recorded in them.
2. Action items created in the period and how many are done.
3. Agent calls kept: owner, due date and priority changes the agents made that nobody changed back.

### Export

1. PDF: Meeting recap (pick a meeting), Weekly summary (your last 7 days), Project report (pick a project). Preview a PDF in the drawer before downloading.
2. CSV: Meetings, Action items (all or one status), Tasks.
3. To email a recap to the people who were there, open the meeting’s Follow-up tab.

**Tip:** Overdue in the title counts open items whose due date has passed, whenever they were created.

**Tip:** Learning effectiveness moved to Settings, under the learning panel.

---

## 16. Search

One search for meetings, decisions, action items, tasks, projects and your notes. The ⌘K palette runs the same search.

1. Press ⌘K anywhere for the palette, or open Search from the rail.
2. Type a few words. Results group by type and show the words that matched.
3. Choose View source on a timed result to open the supporting transcript at that moment.
4. Choose Ask Entomate or press Tab after typing a query in the palette. On Search, switch to Ask to submit a question with sources.
5. Press ⌘S or + Notes to keep a result.

### Notes

1. Notes collect what you clip from searches, decisions and transcript lines.
2. Notes are private to you. Edit them in place.
3. Copy as Markdown to paste them anywhere.

### Recap a month or compare two periods

1. Open Search › Ask. Try “What changed in October 2026?” to recap workspace meeting evidence for that month.
2. Choose Compare date ranges or type a question such as “Compare last week with the week before.” Review the exact dates and workspace before choosing Compare periods.
3. For “Compare the 2 weeks before launch with the 10 days after,” pick the matching project milestone or enter a date. Check the two windows and edit them when needed.
4. Enter day or week counts on either side. If you give a range, an approximate count, or a minimum or maximum, choose a precise count when prompted.
5. Open the answer’s citations to review the supporting transcript passages.

> **Note:** Search › Ask provides the date and milestone comparison controls. The Ask Entomate panel also answers general workspace questions.

### Matches by meaning

1. Once meetings are indexed, Search combines matches by meaning with exact word matches.
2. Use View source to check the passage and jump to its timecode when one is available.

**Tip:** ⌘↵ in the palette opens the same query on the Search page.

**Tip:** On the Search page, / puts the cursor in the search field.

---

## 17. Ask Entomate

An assistant that answers from your own meetings, tasks, projects and calendar, from any page.

1. Press ⌘/ (Ctrl+/ on Windows), or Ask Entomate on Today, to open it.
2. Type a question, or press the mic and speak it.
3. While it works you see what it is checking: meetings, tasks, projects, the calendar. The answer streams in.
4. Your conversation is kept, so it is still there after a reload or on another device.
5. Press New chat to start fresh.
6. Press History to see your recent conversations. View all conversations opens a page with every one: search their titles and messages, open one, or delete one or many.

### It knows the page you are on

1. On a meeting, it can read that meeting’s transcript, summary and action items.
2. Elsewhere it offers questions that fit the page.
3. A chat from another page, or older than 30 minutes, is set aside when you open it.

### Heads-ups

1. When something needs you, such as an overdue task or action item, or a meeting within the hour, the Ask Entomate button says how many are waiting. No pop-ups.
2. Open it to see them under Needs attention. Press one and Ask Entomate helps you deal with it.
3. A heads-up goes away by itself when the task is done or its date moves.

**Tip:** Try "What did I promise this week?" or "What is still open from my last client call?"

**Tip:** Drag the panel edge to make it wider. Double-click the edge to reset it.

---

## 18. Ecosystem Integration

Connect Entomate with Pulse and Logos Vision for cross-app meeting sync and intelligence sharing.

1. Open Settings › Integrations and press Manage on Logos Vision and Pulse.
2. Connect Pulse and/or Logos Vision by entering the API URL and service token.
3. Click Test Connection to verify the link is working.
4. Once connected, meeting recaps and action items sync automatically.

### Pulse Integration

Sync meeting intelligence with the Pulse communication app.

1. Meeting recaps are posted to the #entomate-meetings bot channel in Pulse.
2. High-priority action items are posted to #entomate-tasks.
3. Pulse can auto-export recordings to Entomate for AI processing.
4. Pull recordings from Pulse on-demand or on a schedule.

### Logos Vision Integration

Sync action items and contacts with the Logos Vision CRM.

1. Action items sync as CRM tasks automatically.
2. Meeting attendees are synced as CRM contacts.
3. Task completion status syncs back to Logos Vision.
4. Meeting intelligence provides context for CRM deal management.

### Event Log & Monitoring

1. View inbound and outbound events in the same Logos Vision and Pulse drawer.
2. Each event shows direction, status, timestamp, and processing time.
3. Failed events can be retried with one click.
4. Event stats show delivery rates and error counts.

### Auto-Sync & Recording Pull

1. Enable auto-sync to periodically check Pulse for new recordings.
2. Recordings are imported and processed through the AI pipeline automatically.
3. The recordings list is posted to the Pulse bot channel with an Export All option.
4. Individual recordings can be requested on-demand.

**Tip:** Press Test all in Settings › Integrations to catch issues early.

**Tip:** The event log is your best tool for diagnosing sync failures.

---

## 19. Settings

Settings groups Personal, Meetings & integrations, and Workspace.

1. Open Settings from the toolbar, or press ⌘,.
2. Type in Find a setting to jump straight to one.
3. On desktop, choose a section from the sidebar. On phones, choose a section from the directory and swipe right to return.

### Profile and notifications

1. Open Profile to edit your display name. Choose Upload photo to add a photo, or use Replace photo or Remove photo, then choose Save profile.
2. Overdue task emails: one email a morning listing tasks assigned to you that are past due.
3. Browser alerts: desktop alerts from this browser when Entomate is not in front.
4. Sign out.

### Appearance

1. Theme: Light, Dark or System.
2. Design style and palette for this browser.
3. Reduce motion for fewer animations.
4. Open the logo motion gallery to preview designs and choose your active logo. Your signed-in logo choices follow your account.

### Recording

1. Pick your microphone and allow it in the browser.
2. Add meetings to Google Calendar after they are processed, with the summary.
3. Bot auto-join: connect Google Calendar, turn auto-join on and choose which meetings. The next 24 hours show what the bot will do.

### Meeting agents

1. Turn the Owner, Priority, Deadline and Follow-up agents on or off.
2. Set how sure an agent must be before it applies a change.
3. What the agents learned: review suggested and approved Owner and Priority preferences for this workspace.

### Integrations

1. The status of each service: AI, database, Google Calendar, Logos Vision, Pulse and Slack.
2. Press Test all to check them at once, or Set up / Manage on one.
3. Claude and ChatGPT: press Connect, copy the address and add it as a custom connector in either app, then choose Allow when Entomate asks. They can read your minutes, transcripts, action items, tasks and projects, and cannot change anything. Disconnect them in the same place.
4. Two-way Slack is on hold until each workspace can connect its own Slack.

### Workspace

1. People & access is where you invite people, change roles, revoke invites and remove members.
2. Plan & billing shows your subscription and usage.
3. Data & privacy sets how long recordings are kept and which consent rules the bot follows.
4. In General, owners and admins can archive the workspace. Owners can permanently delete it.

**Tip:** Old links to a Settings tab still land on the right section.

---

## 20. Keyboard Shortcuts

The keys that work today. Cmd on Mac, Ctrl on Windows.

1. Press ⌘? on any page to see this list as an overlay.
2. Shortcuts don’t fire while you are typing in a field, except Esc.

| Keys | What it does |
|---|---|
| ⌘ K | Open the palette: search, ask, go to a page |
| ⌘ / | Ask Entomate |
| ⌘ ? | Show all shortcuts |
| ⌘ M | New meeting |
| ⌘ , | Settings |
| Esc | Close a drawer or dialog |
| Ctrl / Cmd | Hold to peek at navigation shortcuts |
| Ctrl / Cmd 1-6 | Today, Meetings, Tasks, Projects, Automations, Insights |
| Ctrl / Cmd 7 / 8 / 9 / 0 | Search / User Guide / Bot (admins) / Notes |
| > | Find commands only in the toolbar palette |
| Right | Complete the best palette match at the end of the input |
| / | Search on Tasks, Search and this guide |
| N | New task on Tasks, new recording on Today |
| R | Refresh Today |
| T | Open Tasks, from Today |
| ? | Today’s keys, on Today |
| Tab | Ask about the current palette query |
| ⌘ S | Keep a palette result in Notes |
| ⌘ ↵ | Open the palette query in Search |

---

## 21. Troubleshooting

Common issues, fixes, and frequently asked questions.

1. Check this section when something does not work as expected.
2. Most issues can be found by pressing Test all in Settings › Integrations.

### Sign-In Issues

1. Entomate uses Google sign-in through Supabase.
2. Make sure you are using a Google account.
3. Ensure pop-ups are not blocked in your browser.
4. Try clearing cookies and signing in again.

### Meeting & Transcription Issues

1. Open Settings › Integrations and press Test all. AI must show Up.
2. Check that the microphone is Allowed in Settings › Recording.
3. If no action items appear, the meeting may not have a transcript yet. It shows Being written until it lands.
4. If the bot did not record, the meeting page says why: for example it was not let in, or the bot hours ran out.

### Audio & Microphone Issues

1. In Settings › Recording, check the right microphone is picked and press Check.
2. If it says Blocked, allow the microphone in your browser’s site settings.
3. Check that your microphone is not muted by your computer.

### Calendar and auto-join issues

1. Open Meetings › Upcoming. If it says No calendar, press Connect calendar.
2. Each meeting says why the bot will or will not join: for example No video link, Someone else organises it, or Skipped.
3. If the bot should join meetings other people organise, set auto-join to every meeting with a video link in Settings › Recording.
4. Auto-join needs an owner or admin.

### Automation Issues

1. Check that the automation’s toggle is on.
2. Use the Test (dry run) feature to verify logic.
3. Check execution history for error messages.
4. Verify that connected integrations are working in Settings.

### Slack Issues

1. Two-way Slack is on hold until each workspace can connect its own Slack.
2. Settings › Integrations shows its status.

### Notification Issues

1. In Settings › Notifications, check that Browser alerts says Allowed. If it is blocked, allow it in your browser’s site settings.
2. Overdue task emails are on the same section.

### Can I use Entomate without recording meetings?

*You want to use Tasks, Projects and Automations on their own.*

- Yes: all features work independently of meeting recordings.
- Create tasks and projects directly from their pages.
- Automations can run on a schedule or from a webhook, not only after meetings.

### How do meeting agents learn?

*You keep changing the owner or priority Entomate assigns to a recurring action item.*

- Edit the action item to change the priority an agent set or replace an agent-assigned owner with a workspace member.
- Repeated corrections across at least three meetings with the same title and action-item wording can suggest a preference.
- A workspace owner or admin can approve it in Settings › Meeting agents › What the agents learned, or from the Learning row on Today.
- On matching action items, Priority uses the approved priority and Owner uses the approved owner when the item is unassigned.

### Can I export my data?

*You need to get your data out of Entomate for external analysis.*

- Open Insights and press Export for PDF reports and CSV data exports.
- Export meetings as Markdown: Meetings › Select, pick them, then Export.

### Is my data secure?

*You want to understand Entomate's data security model.*

- Each workspace only sees its own data, enforced by the database itself.
- All connections are encrypted.
- Settings › Workspace › Data & privacy sets how long recordings are kept and the consent rules the bot follows.

### What languages does transcription support?

*You need to transcribe meetings in a language other than English.*

- The bot transcribes most major languages and follows along when people switch language mid-call.
- There is nothing to set.

### What happens if I archive my workspace?

*You need to understand the soft-delete recovery window.*

- Members lose access at once.
- You have 30 days to restore it from the recovery screen.
- After 30 days the workspace and its data are deleted for good.
- Your personal account and profile are not affected.

### Can I change my plan later?

*You want to upgrade, downgrade, or switch billing cycles.*

- Owners and admins can change it from Settings › Workspace › Plan & billing.

**Tip:** Most issues show up when you press Test all in Settings › Integrations.

---

## 22. What's new

- **December 25, 2026** (Meetings): Share recap can make a read-only link to the minutes, and each meeting shows who talked for how long.
- **December 25, 2026** (Settings): Settings › Integrations can connect Claude and ChatGPT, so you can ask them about your meetings. They can read, not change.
- **November 29, 2026** (Meetings): Meetings has a Start screen and saved workspace. The browser recorder adds a private mic check, noise reduction, Auto mic level, and speaker echo warnings.
- **November 29, 2026** (Live rooms): Host a live room with a guest link, optional transcription, live summary and task approval, and participant audio recording where available.
- **November 29, 2026** (Recording playback, mixes & clips): Review gaps and possible echo, listen to aligned participant tracks, adjust a recap mix, and save private audio clips.
- **November 29, 2026** (Meeting Details): Download PDF and Word recaps and transcripts, rebuild a transcript from audio, and clean up speaker labels.
- **November 29, 2026** (Search): Ask on Search can recap a month, compare confirmed date ranges or milestone windows, and link answers to transcript passages.
- **November 29, 2026** (Today): Customize Briefings from Today and expand action items to read the reasoning behind agent suggestions.
- **November 29, 2026** (Settings): Settings opens as a full page. Profile supports a photo and Appearance has a logo motion gallery.
- **November 25, 2026** (Settings): Settings now has a grouped sidebar on desktop and a directory on phones. Profile can upload, replace or remove your photo.
- **November 23, 2026** (Ask Entomate): History in Ask Entomate: View all conversations opens a page with every chat, search and delete.
- **December 4, 2026** (Meeting Details): Follow-up tab: Edit fixes any part of the email before it goes, and a sent one can be corrected and sent again. It now sends on its own 2 hours after the meeting, not 20 minutes.
- **November 23, 2026** (Meeting Details): Follow-up tab: an email to the people who were there, sent on its own 20 minutes after the meeting unless you edit or stop it.
- **November 23, 2026** (Upcoming meetings): Upcoming in Meetings replaces Calendar: 60 days, a month calendar and Skip or Join per meeting.
- **November 23, 2026** (Today): Today rewritten for the current page: action items, agents, decisions and schedule.
- **November 23, 2026** (Settings): Settings is six sections: You, Appearance, Recording, Meeting agents, Connections, Workspace.
- **November 23, 2026** (Ask Entomate): Ask Entomate keeps your chat across reloads and devices, and shows what it is checking.
- **November 23, 2026** (Billing & Plans): Plans are counted in bot hours. New workspaces start on Free with 2 a month.
- **November 22, 2026** (Tasks): Tasks is one list with meeting action items, an inspector and lanes.
- **November 22, 2026** (Search): One search for the Search page and the ⌘K palette, plus Notes.
- **November 22, 2026** (Automations): Automations, Workflows and meeting agents are one module.
- **November 22, 2026** (Insights): Insights replaces Analytics and Reports: follow-through, owners and exports.
- **November 22, 2026** (Meeting Details): Real names on speaker labels, summary templates per meeting type, and “From last time”.
- **November 22, 2026** (Upcoming meetings): Bots can join your calendar meetings on their own.
- **November 22, 2026** (Today): Today shows the live call or next meeting, open items and agent calls.
- **November 22, 2026** (Keyboard Shortcuts): The shortcut list now shows only the keys that work.
- **November 21, 2026** (Meetings): Live captions while recording; a pressed timecode plays the recording.
