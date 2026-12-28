# Relay · Counter-Strike: Source replay research

Standalone React, TypeScript, Vite and Three.js spectator viewer. GDR parses a local CS:S demo in a Web Worker. Map geometry, images and player rigs come from your own local files. The browser handles playback independently of Blender, Steam, the running game and any remote renderer.

## Start the viewer

Use Node.js 24 LTS with npm and a desktop browser with WebGL 2 and local folder selection. In PowerShell:

```powershell
Set-Location 'D:\css-3drendered-browser'
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1 --port 5180 --strictPort
```

Open [Relay](http://127.0.0.1:5180/). Keep the terminal open. Ctrl+C stops the server. Skip `npm.cmd ci` on subsequent starts when dependencies already match the lockfile. The production command `npm.cmd run build` type-checks and writes `dist`. Serve that directory over HTTP for ES module and worker support.

## Open a replay

1. Choose **Open demo** or drop an uncompressed CS:S `.dem`. Prefer SourceTV for multi-player visibility. GDR supplies the server, recording client, player list, duration, ticks, map, rounds and warnings when available.
2. The viewer automatically requests `assets/<map>.glb`, `assets/t.glb`, `assets/ct.glb` and `assets/gear.glb` from the local server. Prepare Dust II and Inferno with the command below. For another map use the command below and click **Retry default assets**. The production build can use a private copy of the GLBs under `dist/assets/` on the same origin. Keep the server local.
3. The app automatically matches the map filename from the recording. It prefers a prepared map GLB over a BSP. The map GLB must come from this project's exporter because it carries the map identifier, map CRC candidates and lightmap convention. A CRC mismatch, where comparable, appears in the HUD. Use the exact map revision from the demo and select the corrected folder if positions are misaligned.
4. **Asset folder** and **Change folder** override the automatic map choice. Use **Use default assets** to return to the project folder. Explicit team GLBs take priority over the default ones. **Add files** prepends files, so you can also select your game installation first, then add just the three actor GLBs for live BSP loading with animated characters and held models. Local files are held for the current page session. There is no upload service or game content download.

## Prepare local assets

Game files are read-only inputs. Use only assets you are entitled to use. Converted maps and team GLBs contain Valve content and must stay private. The ignored `assets/` and `.tools/` directories stay out of version control and the Vite production bundle. Only distribute project source and code builds you have rights to share.

This checkout uses `E:\Counter-Strike Source`. After installing the offline tools described below, rebuild Dust II, Inferno, both animated teams and the equipment pack with:

```powershell
Set-Location 'D:\css-3drendered-browser'
npm.cmd run assets:prepare
```

The command validates the game folders, map files and conversion tools before exporting. Override the installation with `npm.cmd run assets:prepare -- -GameRoot 'X:\Counter-Strike Source'`. For maps alone, use `npm.cmd run assets:prepare -- -SkipPlayers`. To select other maps, run `./tools/prepare-assets.ps1 -Maps de_nuke,de_train -SkipPlayers` in PowerShell. All outputs stay in the ignored `assets/` folder; game files remain unchanged.

### Maps

The Node command uses the same GMV archive, BSP, prop and material decoder as the in-browser path. Blender is optional for building maps. Use the folder that contains both `cstrike` and `hl2`. For example:

```powershell
Set-Location 'D:\css-3drendered-browser'
$gameRoot = 'E:\Counter-Strike Source'
npm.cmd run map -- "$gameRoot" de_dust2
npm.cmd run map -- "$gameRoot" de_inferno
```

Each command reads `cstrike/maps/<map>.bsp`, loose content and VPKs, then writes `assets/<map>.glb`. Pass an optional third argument for a different output directory. Convert only the maps you need. Rebuilding the same name replaces that generated file. Use a loose original BSP from your installation for custom maps. The converter requires Node 24 for direct loading of the shared TypeScript module and the filesystem Blob API. It prints a material and sky summary and stops if no diffuse textures decode.

The GLB embeds diffuse PNGs, indexed geometry, material batches, supported static prop placements, sky faces and a secondary UV atlas when available. It retains native Source units and positions. The glTF root rotates from Z-up to Y-up. The viewer reverses that rotation once. Atlas data uses the occlusion slot with strength zero and an extras flag so the viewer can recover the full RGB baked lightmap. Generic glTF viewers can show different lighting.

Source props with a self-contained, single-frame sequence-zero pose bake their authored bone transforms before placement. This corrects Inferno's elevator gate appearing edge-on above the stairs. Unsupported multi-frame, blended, streamed or delta poses retain the existing bind-pose fallback; moving doors are not reconstructed from demo animation state. Rebuild an existing map GLB after updating the converter, then reload the viewer and reopen the demo. `node --test tools/test-source-prop-pose.mjs` checks pose skinning and unsupported-data fallbacks. Original game files are unchanged.

### Animated players and held models

The preparation command rebuilds the three private outputs from your installed game. Restart the dev server if it was open while rebuilding, then reopen the demo. Existing map GLBs work without reconversion. The automatic loader also accepts `gear.glb` through **Add files**. Asset selection is local to this session.

Use [Blender 4.5 LTS](https://download.blender.org/release/Blender4.5/) and [Plumber 1.2.1](https://github.com/lasa01/Plumber/releases/tag/v1.2.1) and [SourceIO pinned to 3dad0b1e](https://github.com/REDxEYE/SourceIO/tree/3dad0b1e3242fb4065809c43103c238b07b85c94) for a new build. Only offline conversion needs these tools. On Windows x64, unpack portable Blender under `.tools` and extract the matching Plumber binary ZIP into `.tools/plumber` with its `__init__.py`, API and native module at the top level. Extract the [SourceIO archive](https://github.com/REDxEYE/SourceIO/archive/3dad0b1e3242fb4065809c43103c238b07b85c94.zip) into `.tools`, retaining its `SourceIO-3dad0b1e3242fb4065809c43103c238b07b85c94` directory. Blender imports the Python libraries in background mode. Registration through its UI is optional.

```powershell
Set-Location 'D:\css-3drendered-browser'
$gameRoot = 'E:\Counter-Strike Source'
$blenderExe = '.\.tools\blender-4.5.3-windows-x64\blender.exe'
& $blenderExe --background --factory-startup --python-exit-code 1 --python tools/players.py -- "$gameRoot"
```

Change the game root and Blender executable path for another installation. Optional arguments after the game folder include `--sourceio <path-to-SourceIO-directory>`, `--plumber <path-to-plumber-directory>` and `--output <private-output-folder>`. Running this command replaces the two generated player files and the cosmetic model pack. All game inputs remain read-only. The conversion reads loose content and mounted VPKs and embeds geometry, skinning, images and animation channels.

### Clip inventory and reconstruction

The local build selected `t_phoenix` and `ct_urban`. Each has a 50-bone rig. The older team GLBs contained three reconstructed poses per side. The individual MDLs supplied only a reference action through Plumber. Their shared animation-only include, `models/player/cs_player_shared.mdl`, contains **1,382 animation descriptors** in this installation. Plumber expected companion vertex data for that include. SourceIO's v44 reader decodes the shared motion samples separately. The converter matches named bones on the imported rigs, converts local transforms to bind-relative keyframes and exports the selected actions as GLB. This keeps Source format decoding in the existing tools.

| Game clips carried into each team GLB | Selection in the viewer |
| --- | --- |
| Idle and crouched idle | Limited ground displacement and the sampled crouch flag. |
| Walk, run and crouch-walk, each with forward, backward, left and right cycles | Horizontal sample speed and the dominant direction relative to recorded yaw. |
| Jump | Air flag transition, held midair pose and the tail of the same sequence on landing. |
| Death | A 0.45-second collapse into the shared clip's final fallen pose following an attributed kill, anchored at the most recent reliable live sample. |
| Nine holding poses | A representative upper-body sample for each available animation profile. |
| Three firing overlays | Short additive actions selected from the GLB for eligible recorded shot events. |

The two team exports each carry 28 clips. The 30 local third-person art entries in `gear.glb` share embedded textures. The converter uses Plumber for the original world meshes and rig metadata. Three.js binds the selected visual to a matching named node of each spectator actor. A player change or equipment switch replaces the visible instance. Unsupported keys leave the slot empty. Some variants share a pose. The two sides use one representative character each.

The same pack now includes 29 original first-person models with hands, baked at their authored idle pose. Eyes view draws the recorded equipped model in a separate camera pass. Firearm shot events trigger a 90 ms muzzle flash and short muzzle streak at the model's muzzle attachment, with a 220 ms cosmetic weapon recoil response. The response is derived from demo time, so pausing and seeking preserve it. Knives, utilities, dead players and mismatched shot/equipment keys do not trigger gunfire. Missing first-person assets leave the weapon slot empty; rebuild `gear.glb` with the current exporter to add them. Reload the viewer after rebuilding.

### Replay authority and limitations

- The parser stays on GDR. It retains the interned string table and reads each track's active item index. Missing keys stay empty except for a brief display of an explicitly named shot item when the track is blank. The spectator status includes the recorded active string when present. The HUD event list excludes high-frequency shots.
- Each player gets an independent skeleton and mixer. Travel distance advances the animation phase. The demo supplies the entire world trajectory. Direction thresholds, stride lengths, stance blending and air/landing timing are estimates. Air flags cannot distinguish jumping from falling or every ladder transition. No ground contact solver is used. Short slides, abrupt turns, imperfect finger contact and clipping are possible.
- Timing comes from absolute demo seconds. The worker indexes player-linked shot and elimination events. During a seek the renderer selects the latest applicable event at or before the playhead. A shot overlay lasts up to 0.34 s. The third-person flash is a depth-tested translucent mesh for up to 75 ms on compatible exported models. A fast playback step can skip it. Eyes view hides the selected third-person character and draws the separate first-person hands, weapon and firing feedback.
- GDR's CS:S adapter maps `weapon_fire` to `shot` and `player_death` to `kill`. The former can include non-firing actions. Melee and utility profiles are excluded from the flash and firing overlay. Unknown, unsupported or mismatched items suppress these effects. An elimination never implies a shot. The viewer reports absent player-linked shots and missing active item tracks in notices. No damage, collision, projectile or hit simulation runs.
- The death presentation is a representative cosmetic choice. It blends into the final fallen pose over 0.45 seconds, skipping the original clip's upright arms-up gesture, and remains visible for at most 3.4 demo seconds. It requires a kill event and a living position within 0.32 s before the event. The actor holds that position, hides its item and stops on a new round or a return to a live sample after an absence. An unrecorded disappearance never starts this sequence. A partial demo may omit the relevant player, shot, state change or location.
- The HUD marks reconstructed motion. GDR supplies the sampled transforms and flags. The game client's exact blend weights, sequence decisions, cosmetic choices and contact points are unavailable. Original clip provenance and inferred playback choices are distinct. There is no ragdoll or per-client animation state machine.

### Direct BSP and VPK alternative

Select the full game root with **Asset folder**. Include `cstrike/maps/<map>.bsp`, the game's `*_dir.vpk` indexes and the corresponding `*_000.vpk`, `*_001.vpk` etc. Include the shared Half-Life 2 textures and models under `hl2`. For custom content preserve the relative `maps`, `materials` and `models` directories, including VMT/VTF, MDL/VVD and DX90 VTX files. The loader tries the BSP's embedded ZIP, loose files and mounted VPKs. Use an unpacked BSP if the original geometry is compressed.

Use the textured mesh count and **notices** to diagnose missing VPK chunks or custom materials. The browser can also load static local team MDLs directly. Add the prepared team GLBs to enable rigged animation. If both representations are absent the viewer shows colored directional markers. A missing map leaves the recording metadata accessible. A corrupt GLB can be replaced via **Change folder**. Use **Add files** to supply a matching file by name.

## Playback

The initial playhead is paused at the first visible living player sample when one exists. The timeline spans the decoded samples. A truncated recording can end earlier than the header duration.

| Control | Behavior |
| --- | --- |
| Play / pause, time slider, speed | Seek in seconds or play at 0.25× through 4×. Space toggles playback and left/right arrows skip five seconds when the canvas has focus. |
| Round arrows and list | Restart the current round or go to a previous/next start. Requires round events. |
| Player list | Choose a target. Inactive players have no live pose at the current time. The camera holds its last position until the player returns or you switch. |
| Eyes | First-person hands and equipped weapon, shot-triggered muzzle feedback and cosmetic weapon recoil, a center reticle, health, armor, name and side when available. |
| Chase | Third-person view behind the selected player's aim. |
| Free | Drag on the canvas to turn. W/S fly forward/back, A/D strafe, Q/E descend/ascend. Left Shift accelerates. Origin resets to (0, 0, 128), which may be outside the playable space. |

## Recorded events

The existing GDR worker retains supported kill, grenade, bomb, round and freeze-end events. The upper HUD shows the latest recorded phase and last bomb action with a timestamp. The feed keeps up to five recent notifications for six seconds of demo time. **Match events** jumps to any indexed event, including eliminations and bomb objectives. Seeking reconstructs the feed and round status from the same clock, including events with identical timestamps. Start actions have a separate label from successful plants and defuses. Missing outcomes, sites, countdowns and interrupted attempts are never filled in. Player names and round numbering follow GDR's normalized replay roster and rounds.

## Reconstruction and limits

- **Recorded data.** GDR requests 16 samples per second. Positions, view angles, teams, health, armor, life state and round boundaries depend on the protocol and what the recorder received. The sampler uses linear interpolation and shortest-path yaw, holding the earlier sample at large jumps, long gaps, deaths and team changes. Dormant and absent tracks are hidden. Recorded deaths have a short presentation window described above. The viewer treats an all-zero position as missing. Unknown view angles may be zero-filled by GDR. A POV demo may omit entities outside the recorder's visibility. A parser warning can indicate a partial recording.
- **Map.** GMV targets uncompressed VBSP 19–21. Its support for these layouts is experimental. Missing prop dependencies, HDR-only lighting, unusual lump layouts, unsupported VTF encodings and custom shaders can yield gaps. The same geometry is used in direct and packaged modes. Supported static props appear at the imported transforms. Daylight, a hemisphere fill and the diffuse light atlas approximate Source lighting. Unsupported surfaces use neutral shading and missing sky images fall back to a sky color. The viewer approximates cutouts, transparency and displacement blends. It omits dynamic shadows, accurate refraction, animated materials and simulation of moving props. Some upstream diagnostics are localized. A textured batch count measures image resolution success only.
- **Players.** Skin choices represent each team. Direct MDL fallback geometry has no skeleton and uses a crouch scale. Prefer the prepared GLBs. First-person models use a baked idle pose with cosmetic recoil; reload, draw, firing-bolt and per-client hand animations are not reconstructed. Full upper-body aim blending, inverse kinematics, cloth and dynamic physics are outside the replay presentation.
- **Camera.** Source coordinates stay Z-up. Eye heights, field of view, reticle and chase offset are estimates. No wall collision, scope or exact client camera/punch reconstruction. Cosmetic weapon kick does not change recorded aim. Use Eyes if the chase camera clips through a wall.
- **Resources.** Demo tracks, full map geometry and decoded textures occupy browser and GPU memory. Large installations can take time to index. A smaller asset selection can reduce indexing work. The workers are disposable and transfer typed array buffers to the renderer. The viewer has no persistent asset cache or visibility-set culling.

## Code map

| File | Responsibility |
| --- | --- |
| `src/demo.worker.ts` | Read a File, validate the game, parse via GDR and return replay data or diagnostics. |
| `src/replay.ts` | Typed replay subset, map naming, visibility and pose interpolation. |
| `src/assets.ts`, `src/assets.worker.ts`, `src/source.ts` | Asset messages, local archives, BSP selection, material lookup and model loading. |
| `src/scene.ts`, `src/glb.ts`, `src/animation.ts`, `src/gear.ts` | Geometry, Three.js textures, player instances and GPU cleanup. |
| `src/first-person.ts` | First-person hands/weapons, muzzle feedback and deterministic cosmetic weapon recoil. |
| `src/camera.ts`, `src/playback.ts` | Spectator controls and playback clock. |
| `src/main.tsx`, `src/viewer.tsx`, `src/style.css` | File selection, metadata, worker lifecycle, 3D viewport, controls and HUD. |
| `src/match-hud.tsx` | Time-indexed round, objective and elimination overlay with event seeking. |
| `tools/map.mjs`, `tools/players.py` | Offline map, skeleton, animation and prop packaging. |

## Research and attribution

- [GDR CS:S source](https://github.com/shibisty/gdr/tree/master/packages/css) and [@gdrjs/css on npm](https://www.npmjs.com/package/@gdrjs/css) supply the Source 1 demo parser. The project uses the npm engine and core replay API, including angle interpolation and BSP CRC comparison.
- [GMV Source 1](https://www.npmjs.com/package/@gmvjs/source1) and [GMV core](https://www.npmjs.com/package/@gmvjs/core) supply browser-compatible asset readers. The core and Source plugin are pinned together because their APIs differ across releases.
- [SourceUtils](https://github.com/Metapyziks/SourceUtils) illustrates a server/export workflow. [webgl-source](https://github.com/toji/webgl-source) describes a WebGL renderer with extracted assets and PNG conversion. [cs-viewer](https://github.com/Elkhan-Isayev/cs-viewer) demonstrates browser spectator playback for CS 1.6 on GoldSrc. These were design references.
- [Plumber](https://github.com/lasa01/Plumber) supplies the Blender MDL, VPK and material import API. It supports VMF for editable maps. The shared GMV path keeps the compiled BSP coordinates and baked lighting without decompiling to VMF. [SourceIO](https://github.com/REDxEYE/SourceIO/tree/3dad0b1e3242fb4065809c43103c238b07b85c94) provides the offline animation decoder (MIT, copyright 2020 REDxEYE). [Source Asset Viewer](https://github.com/ydedwq1/Source-Asset-Viewer) illustrates model and map GLB conversion. [SourceUtils](https://github.com/Metapyziks/SourceUtils) illustrates server-side exports. Source Asset Viewer and SourceUtils served as references.
- [glTF Transform](https://gltf-transform.dev/) and [pngjs](https://www.npmjs.com/package/pngjs) are MIT-licensed build dependencies. [Blender](https://www.blender.org/about/license/) and Plumber (GPL-3.0-or-later) are separate offline tools. Their licenses apply to the tools. Game assets retain their owners' rights.
- React and React DOM provide the UI, Three.js provides WebGL rendering, and TypeScript, Vite and the Vite React plugin provide the build. Exact versions are in `package-lock.json`.

- [Three.js AnimationMixer](https://threejs.org/docs/pages/AnimationMixer.html), [AnimationAction](https://threejs.org/docs/pages/AnimationAction.html), [SkinnedMesh](https://threejs.org/docs/pages/SkinnedMesh.html) and the [Khronos glTF animation guide](https://github.khronos.org/glTF-Tutorials/gltfTutorial/gltfTutorial_006_SimpleAnimation.html) informed the per-player skeleton clones and direct time sampling.

## Third-party licenses

The runtime libraries use MIT licenses. Vite emits a license report in `dist/licenses.md`. Retain the following worker dependency notices alongside that report when redistributing a build.

GDR packages (@gdrjs/core, css, source1, cstrike and csgo) and GMV packages (@gmvjs/core and source1). MIT License. Copyright (c) 2026 Alexander Shibisty.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Verification status

This checkout was prepared from `E:\Counter-Strike Source`. `npm ci` and `npm run build` passed, as did the PowerShell preparation script's syntax check, missing-installation rejection and default-path map export. Vite reports an advisory for the lazy viewer bundle.

The private `assets/` folder contains rebuilt `de_dust2.glb`, `de_inferno.glb`, `t.glb`, `ct.glb` and `gear.glb`. Dust II has 154 textured batches out of 154, six sky faces and a lightmap. Inferno has 347 textured batches out of 349, six sky faces and a lightmap; its two untextured batches both use `liquids/infernowater`. The exporter emits a generic missing-diffuse warning for these batches even with the installation's VPK parts present.

Blender 4.5.3, Plumber 1.2.1 and the pinned SourceIO revision rebuilt both team rigs and the equipment library. The Blender archive matched its published SHA-256 checksum. Reading the resulting GLBs confirmed 50 bones and 28 clips per team, embedded images and 30 equipment entries. Blender reported a sampler warning for a material with multiple image nodes. Local HTTP checks returned 200 for the viewer and all five GLBs. Conversion logs are retained privately under `.tools/`.

The updated exporter rebuilt `gear.glb` with 30 world models and 29 first-person models. All 24 firearm view models carry a muzzle attachment. Browser fixture checks on port 5180 passed for equipped AK/USP/AWP geometry, visible AK/AWP muzzle effects, recoil settling, suppression for knives/mismatched items/dead players and restoring the same death pose after seeking. Visual inspection confirmed first-person hands/weapons, a muzzle flash/streak and a fallen body; the pelvis drops from 37.4 to 7.1 Source units. The final TypeScript/production build and diff whitespace check passed; the existing bundle-size advisory remains.

In-game scale, motion, attachment alignment, material appearance, event timing, full playback/seek behavior and rendering performance remain unverified with a real recording on this installation. The first-person recoil and death collapse are cosmetic reconstructions, not recorded client animation or ragdoll simulation.

