<div align="center">

<img src="icons/icon128.png" alt="FocusForge Logo" width="80"/>

# ⚔ FocusForge

**A gamified Pomodoro extension that guards your focus — and punishes distraction.**

[![Version](https://img.shields.io/badge/version-1.0.0-ff3c5a?style=flat-square)](https://github.com/yourname/focusforge/releases)
[![Manifest](https://img.shields.io/badge/manifest-v3-4488ff?style=flat-square)](https://developer.chrome.com/docs/extensions/mv3/)
[![License](https://img.shields.io/badge/license-MIT-00e887?style=flat-square)](LICENSE)
[![Browser](https://img.shields.io/badge/browser-Chrome%20%7C%20Edge%20%7C%20Brave-ffd700?style=flat-square)](#-installation)

<br/>

> Set your study time. Pick your tabs. Start the session.  
> Open anything outside your allowed list — and you'll have to **earn** it.

<br/>

</div>

---

## 📸 Preview

| Idle — Ready to Start | Study Session Active | Challenge Screen |
|:---:|:---:|:---:|
| ![Idle](https://via.placeholder.com/200x300/070710/ff3c5a?text=Idle+Screen) | ![Study](https://via.placeholder.com/200x300/070710/ff3c5a?text=Study+Active) | ![Challenge](https://via.placeholder.com/200x300/070710/ffd700?text=Challenge) |

> 📌 *Replace placeholder images above with real screenshots after installing locally.*

---

## ✨ Features

- **⏱ Custom timers** — set any study duration (5–120 min) and rest duration (1–60 min)
- **🔒 Tab blocking** — only your whitelisted tabs are accessible during study
- **🧠 Challenge system** — opening a blocked tab triggers a math/logic puzzle to solve
- **❤️ HP system** — wrong answers cost HP; 0 HP ends your session
- **🔥 Streak tracking** — consecutive sessions multiply your XP reward
- **⬆️ Leveling** — earn XP, level up, increase your max HP
- **📋 Tab review** — 1 min before rest ends, review which tabs to allow next session
- **🔔 Notifications** — get notified when study ends and when rest is almost over
- **🔇 On/Off toggle** — suspend the extension instantly from the popup header
- **💾 Persistent state** — your stats, HP, streak, and level survive browser restarts

---

## 🚀 Installation

> No store required. Takes under a minute.

### Chrome
1. [Download the latest release ZIP →](https://github.com/yourname/focusforge/releases/latest)
2. Unzip the file
3. Go to `chrome://extensions`
4. Enable **Developer Mode** (top-right toggle)
5. Click **Load unpacked** → select the `pomodoro-extension` folder
6. Pin the **⚔ FocusForge** icon to your toolbar

### Microsoft Edge
1. Same steps, but go to `edge://extensions`

### Brave
1. Same steps, but go to `brave://extensions`

---

## 🎮 How It Works

### Before you start
Open the popup and configure:
- **Study duration** — how long you want to focus
- **Rest duration** — how long your break will be
- **Study tabs** — check every tab you'll need during the session (notes, lectures, docs)

### During study
Your session is live. The timer counts down in the popup.

If you open **any tab not on your list**, a challenge fires immediately:

```
┌─────────────────────────────────────┐
│  ⚠ Focus Breach Detected            │
│                                     │
│  CHALLENGE REQUIRED                 │
│                                     │
│  ❤ ❤ ❤ ❤ 🖤  HP: 4/5              │
│                                     │
│  ┌─────────────────────────────┐   │
│  │  What is 13² − 100?         │   │
│  └─────────────────────────────┘   │
│                                     │
│  [  Submit Answer  ]  [← Back  ]   │
└─────────────────────────────────────┘
```

- **Correct** → tab is whitelisted for the rest of the session
- **Wrong** → lose 1 HP, tab closes
- **0 HP** → session ends, streak resets

### When study ends
A notification fires. Rest begins automatically — **no restrictions**, browse freely.

### 1 minute before rest ends
Another notification prompts you to review your tabs for the next session. Choose what stays on your study list, confirm, and the next session starts immediately.

---

## 📊 Progression System

| Thing | How it works |
|---|---|
| **HP** | Starts at 5. Lost on failed challenges. Restored on level-up. |
| **XP** | Earned on session completion: `50 + (streak × 10)` |
| **Level** | Fill the XP bar to level up. Max HP increases by 1 each level. |
| **Streak** | Consecutive completed sessions. Resets on abandon or 0 HP. |

---

## 🗂 File Structure

```
pomodoro-extension/
├── manifest.json       # Extension config (Manifest V3)
├── background.js       # Service worker — timer, alarms, tab blocking, game logic
├── popup.html          # Extension popup UI
├── popup.js            # Popup logic — rendering, state, event handlers
├── content.js          # Content script — injected into pages
├── blocked.html        # Challenge page shown on blocked tabs
└── icons/
    ├── icon16.png
    ├── icon32.png
    ├── icon48.png
    └── icon128.png
```

---

## 🔑 Permissions

| Permission | Why it's needed |
|---|---|
| `tabs` | Detect when new tabs are opened during study |
| `storage` | Save your stats, HP, level, and settings |
| `alarms` | Run study/rest timers in the background |
| `notifications` | Alert you when phases end |
| `scripting` | Inject the challenge overlay into blocked tabs |
| `<all_urls>` | Monitor navigation across all sites during study |

---

## 🌐 Browser Compatibility

| Browser | Supported |
|---|---|
| Google Chrome | ✅ |
| Microsoft Edge | ✅ |
| Brave | ✅ |
| Opera / Vivaldi | ✅ |
| Firefox | ⚠️ Partial (MV3 support differs) |
| Safari | ❌ Requires Xcode repackaging |

---

## 🤝 Contributing

Pull requests are welcome. For major changes, open an issue first to discuss what you'd like to change.

1. Fork the repo
2. Create a feature branch: `git checkout -b feature/your-idea`
3. Commit your changes: `git commit -m 'Add some feature'`
4. Push: `git push origin feature/your-idea`
5. Open a Pull Request

---

## 📄 License

MIT — do whatever you want with it.

---

<div align="center">

Built with focus, for people who actually want to get things done.

**[⬇ Download Latest Release](https://github.com/yourname/focusforge/releases/latest)**

</div>
