/**
 * Screenshots in the User Guide, keyed by section or subsection id.
 * Files live in public/guide/<id>-light.webp and <id>-dark.webp.
 * Screenshots use seeded or local sample workspaces.
 */
export interface GuideShot {
  caption: string
  alt: string
  /** Intrinsic size, so the page doesn't jump while images load. */
  w: number
  h: number
}

export const GUIDE_SHOTS: Readonly<Record<string, GuideShot>> = {
  'getting-started': {
    caption: 'Sign in with Google or with your email to open your workspace.',
    alt: 'The Entomate sign-in page with a Welcome Back card offering Continue with Google and Sign in with Email.',
    w: 1200, h: 750,
  },
  dashboard: {
    caption: 'Today opens on your latest meeting, with overdue action items and agent calls beside it.',
    alt: 'The Today screen showing the Bluepine renewal prep meeting, counts for the week, an Action items table and an Agents list.',
    w: 1200, h: 857,
  },
  meetings: {
    caption: 'Start is where you record, set up a room, or send a bot. Open Meeting workspace for saved meetings.',
    alt: 'Meetings Start with shortcuts for Record, Recording options, Start live room and Send a bot, above recent sample meetings.',
    w: 1200, h: 669,
  },
  'mtg-mic-check': {
    caption: 'Run a mic check before a meeting to compare noise reduction and check your levels.',
    alt: 'Microphone setup with Strong noise reduction and Auto mic level selected, a level verdict and a mic check player.',
    w: 762, h: 590,
  },
  'live-rooms': {
    caption: 'Choose whether your live room uses video, transcription, and participant audio recording.',
    alt: 'The Start live room form for a sample launch review, with audio-only mode, transcription and participant recording enabled.',
    w: 1200, h: 602,
  },
  'room-guest': {
    caption: 'The guest lobby asks for a display name and the applicable consent before joining.',
    alt: 'An audio-only guest lobby with a display name, a microphone control and two consent checkboxes above Join room.',
    w: 750, h: 855,
  },
  'meeting-details': {
    caption: 'Open a saved meeting to see its player, minutes, transcript and export controls.',
    alt: 'A sample launch review with the recording, participant tracks, meeting toolbar and a Minutes tab next to Transcript & recording.',
    w: 1200, h: 709,
  },
  'recording-playback': {
    caption: 'Each participant has a lane on the same clock. Select a marker or solo a track to review it.',
    alt: 'Two waveform lanes with Solo and Mute controls and marked join and leave times.',
    w: 1200, h: 132,
  },
  'recap-mixer': {
    caption: 'Preview the adjusted mix and compare it with the original before saving.',
    alt: 'The Recap mixer controls for balancing voices, listening to the original or adjusted mix, and saving.',
    w: 1200, h: 86,
  },
  'recap-clips': {
    caption: 'Select a time range, then name and save the clip.',
    alt: 'Recap clip controls with a start of 20 seconds, an end of 45 seconds and a name for the handoff.',
    w: 1200, h: 236,
  },
  tasks: {
    caption: 'Tasks lists your own tasks and meeting action items together, overdue first.',
    alt: 'The Tasks list with overdue items at the top, each row showing source, due date, priority and status, and the inspector on the right.',
    w: 1200, h: 857,
  },
  'task-inspector': {
    caption: 'Select a task to open the inspector, where you can set its status and see the meeting it came from.',
    alt: 'The task inspector for an action item showing status buttons, owner, due date, priority, the source meeting and the agent call.',
    w: 1200, h: 857,
  },
  projects: {
    caption: 'Projects shows each deadline on a timeline, with progress, late items and what needs you.',
    alt: 'The Projects screen with a deadline timeline for three projects, a project table with progress bars and a Needs you list.',
    w: 1200, h: 857,
  },
  'proj-detail': {
    caption: 'A project page counts down to its end date and lists its open work and owners.',
    alt: 'The Entomate 1.0 launch project with a countdown to its end date, open and late counts, an Open work table and Who owes what.',
    w: 1200, h: 857,
  },
  automations: {
    caption: 'Automations lists what runs after a meeting, with each one switched on or paused.',
    alt: 'The Automations screen with a table of automations and their last run, Recent runs on the right and the Meeting agents list.',
    w: 1200, h: 857,
  },
  'auto-runs': {
    caption: 'Recent runs shows each run by meeting, and a step that failed is marked in red.',
    alt: 'The Recent runs column of Automations listing runs for seed meetings, with each step marked Sent or Failed.',
    w: 1200, h: 857,
  },
  'ento-assistant': {
    caption: 'Ask Entomate opens from any page and answers with what it can see in your workspace.',
    alt: 'The Ask Entomate panel open over Today, answering a question about overdue tasks with a list of four items.',
    w: 1200, h: 906,
  },
  search: {
    caption: 'Search finds a word across meetings, decisions, action items, tasks and projects at once.',
    alt: 'The Search screen with results for Bluepine grouped into Meetings and Action items, matches highlighted, and a Notes panel.',
    w: 1200, h: 857,
  },
  'search-ask-periods': {
    caption: 'Check the dates of both periods before running a comparison in Search › Ask.',
    alt: 'The date-range form showing start and end dates for two weeks and the Compare periods button.',
    w: 1200, h: 196,
  },
  analytics: {
    caption: 'Insights shows how many action items were done on time and who still owes what.',
    alt: 'The Insights screen with an on-time chart for the last 30 days, a Who owes what table by owner and a list of exports.',
    w: 1200, h: 857,
  },
  ecosystem: {
    caption: 'Manage the Pulse and Logos Vision links from Connections in Settings.',
    alt: 'The Logos Vision and Pulse drawer in Settings showing the Ecosystem Bridge with both apps connected and delivery counts.',
    w: 1200, h: 906,
  },
  settings: {
    caption: 'Use the Settings sidebar or Find a setting. Profile is where you set your name and photo.',
    alt: 'Full-page Settings with grouped sections, a search box and the Profile form.',
    w: 1200, h: 695,
  },
  'set-appearance': {
    caption: 'Choose your theme, reduce motion, or change the Entomate logo in Appearance.',
    alt: 'Appearance settings showing theme choices, reduced motion, design style, palette and logo controls.',
    w: 1110, h: 900,
  },
  organizations: {
    caption: 'Use People & access in Settings to view your team and invite people.',
    alt: 'The Workspace section of Settings showing the Quantum Ecosystems workspace, a Team list with Owner and Admin roles, and data and privacy options.',
    w: 1200, h: 902,
  },
  'keyboard-shortcuts': {
    caption: 'Press the question mark key on any page to see the shortcuts that work there.',
    alt: 'The Keyboard shortcuts drawer open over Today, listing keys to refresh, start recording, open Tasks, search and show shortcuts.',
    w: 1200, h: 906,
  },
}
