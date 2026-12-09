# Metaverse Map

A data-driven 3D Metaverse world and interactive map built with **Three.js**, **Vite**, **nipplejs**, and **Socket.IO**.

## Overview & Features

- **Data-Driven 3D World (`src/regions.json`)**: Spawns region platforms, glowing animated beacons, procedural architectural landmarks (Central Plaza pillars & fountain, Battle Arena octagon walls, Night Market stalls, The Vault bunker dome & bollards), and floating high-DPI 3D region label sprites (`THREE.Sprite`).
- **Live Top-Down Orthographic Map**: Renders a crisp `1024×1024` top-down world map using `THREE.OrthographicCamera` and `THREE.WebGLRenderTarget` with accurate `worldToMap(x, z)` marker alignment and live player heading arrow.
- **Interactive Map Enhancements**:
  - **Zoom & Pan**: Smooth wheel zoom (`1×`–`3.5×`) and clamped pointer-drag panning with one-click **Reset View**.
  - **Live Hover Thumbnails**: Cropped `128×128` region preview thumbnails rendered directly from the live top-down map.
  - **Search & Category Filters**: Instant filtering by region name/description and category (`All`, `Social`, `Game`, `Shop`, `Private`).
  - **Corner Minimap**: Live `160×160` (`110×110` on mobile) corner minimap with real-time player position/heading and clickable full-map toggle.
- **1st-Person & 3rd-Person Avatar Camera (`V`)**: Toggle between first-person exploration and a smooth third-person follow camera with `GLTFLoader` (`/models/avatar.glb`) and an animated procedural explorer fallback.
- **Dual Travel Modes**: Choose between smooth **Teleport (Fade)** or **Smooth Fly** (`THREE.CatmullRomCurve3` arcing over the world with cubic ease-in-out), with locked-region guards and direct 3D beacon raycasting.
- **Dynamic Region Sub-Scenes with Explicit GPU Disposal**: Automatically loads region-specific interactive sub-scenes (with optional `/models/<regionId>.glb` + procedural fallbacks) and explicitly disposes previous geometries, textures, and materials on region switch.
- **Mobile & Touch Controls**: Auto-detected (and manually toggleable `Auto` / `On` / `Off`) `nipplejs` virtual movement joystick and right-side touch-drag camera look.
- **Real-Time Socket.IO Multiplayer**: Syncs player positions and headings at `10 Hz`, renders color-coded remote avatars with floating ID badges, validates teleports and `500ms` cooldowns server-side, and broadcasts live per-region player counts to both the map UI and 3D beacon labels.

## Ports & Local Setup

| Service | Port | URL |
| --- | --- | --- |
| Vite Frontend Client | `5186` | `http://localhost:5186` |
| Socket.IO Multiplayer Server | `3086` | `http://localhost:3086` |

### Commands

```bash
# 1. Install dependencies
npm install

# 2. Run full stack (Socket.IO server on :3086 + Vite client on :5186)
npm run dev

# 3. Run frontend only on :5186 (with graceful offline fallback)
npm run client

# 4. Build production static bundle into dist/
npm run build
```

## Controls Reference

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | Move around the world |
| `Shift` (Left) | Sprint |
| Click Canvas | Lock pointer for mouse look (or click a 3D beacon when unlocked to inspect it) |
| `M` | Toggle the full interactive world map |
| `V` | Toggle 1st-person / 3rd-person avatar camera |
| Scroll / Drag on Map | Zoom (`1×`–`3.5×`) and pan the full map |
| Touch Joystick / Right Drag | Mobile movement and camera look (`Touch UI: Auto / On / Off`) |

## Project Structure

```text
metaverse-map/
├── index.html          # App shell, HUD, minimap, touch controls, map panel & details
├── package.json        # Dependencies and dev/build scripts
├── server.js           # Socket.IO multiplayer server (port 3086)
├── vite.config.js      # Dedicated Vite dev server config (port 5186)
└── src/
    ├── main.js         # Three.js world, sub-scenes, map renderer, travel & Socket.IO client
    ├── regions.json    # Region metadata, positions, yaw, colors & lock status
    └── style.css       # Full-viewport UI, map overlays, touch zones & responsive styles
```
