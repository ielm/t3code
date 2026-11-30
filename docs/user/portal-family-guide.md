# Installing & Setting Up Portal

Portal is our family desktop app for working with AI agents, interactive canvases (planners, boards, charts, diagrams), and projects. It updates itself automatically from GitHub Releases.

---

## 1. Download & Install

Open the latest release page: **https://github.com/ielm/t3code/releases/latest**

### On Mac

1. Check which chip your Mac has: click the **Apple menu () → About This Mac**.
   - **Apple M1 / M2 / M3 / M4** → download `Portal-<version>-arm64.dmg`
   - **Intel** → download `Portal-<version>-x64.dmg`
2. Double-click the `.dmg`, then drag **Portal** into **Applications**.
3. Open **Portal** from Applications (or Spotlight). The app is signed and notarized by Apple, so it opens normally without Gatekeeper warnings.

### On Windows (Intel / x64)

1. Download `Portal-<version>-x64.exe`.
2. Double-click the installer to run it.
3. Because the Windows build is not code-signed yet, Windows Defender SmartScreen will show **"Windows protected your PC"**:
   - Click **More info**
   - Click **Run anyway**
4. Follow the installer prompts; Portal will launch automatically when finished.

---

## 2. Sign In with Google (Antigravity + Gemini 4 Neon)

1. In Portal, click the **Settings** gear icon (bottom-left) → **Providers**.
2. Find **Antigravity** and turn it **On**.
3. Click **Install runtime** (downloads Google's managed Antigravity runtime, ~1.3 GB — takes a minute or two).
4. Set **Sign-in method** to **Google account**, then click **Sign in**.
5. Complete sign-in in your browser using our shared family Google account and return to Portal.
6. Start a new thread and select **Gemini 4 Neon** from the model picker below the composer.

---

## 3. Customize Themes & Try Canvases

- **Themes**: Go to **Settings → Appearance** to switch between Portal's default light/dark theme or any of the 30 built-in color palettes (Tokyo Night, Catppuccin, Nord, Gruvbox, Rosé Pine, Dracula, and more).
- **Starter Canvases**: Inside any thread, click the **+** button in the right panel header to open a ready-made canvas:
  - **Dunn — Scheduling & Planning**: interactive Gantt chart, Calendar, Kanban Board, and Timeline sharing one live schedule.
  - **Board**, **Charts**, **Diagram**, **Grid**, **Code**, and **Text** canvases — you can also ask the agent in chat to build or customize any canvas for you.

---

## 4. Connect from Your Phone (iPhone or Android)

You can use the regular **T3 Code** app from the App Store or Google Play to talk to Portal on your computer.

1. _(Recommended for away-from-home access)_ Install **Tailscale** on your computer and phone and sign in to our family tailnet.
2. In Portal on your computer, open **Settings → Sharing & access**.
3. At the top under **Connect a phone**:
   - Click **Turn on remote access** (Portal restarts once).
   - Click **Show QR code** (automatically uses Tailscale when active, or home Wi-Fi).
4. In the **T3 Code** app on your phone:
   - Tap **Add environment** (or **Settings → Environments → `+`**), then **Scan QR code**.
   - Scan the QR code on your computer and tap the **checkmark (`✓`)** in the top-right corner.

_(Tip: Keep your computer awake with Portal running—or turn on **Settings → General → Background service**—so your phone can connect even when the Portal window is closed.)_

---

## 5. Staying Up to Date

Portal checks for new releases automatically. When an update is ready, you'll see an update indicator in the app—click **Restart to update** to install it. (On Windows, click **More info → Run anyway** again if SmartScreen prompts.)
