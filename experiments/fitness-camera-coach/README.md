# Fitness Camera-Angle Coach

Casual squat form coach in a single local web page. It uses your webcam, runs conventional on-device pose from a CDN, overlays a skeleton, shows on-screen knee and hip angle estimates, offers cues (with optional speech), and counts reps.

Training aid only. Not medical advice, not diagnostic, and not a joint-measurement tool.

## Run it

Serve this folder over `http://localhost` (the pose model cannot load from `file://`).

```bash
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). Allow the camera when asked.

On a phone, the page asks for the rear camera first, then falls back to the front camera.

## Use it

1. Wait until the pose model is ready, then press **Start camera**.
2. Stand so hips, knees, and ankles stay in the frame. A side or three-quarter view reads squat depth more clearly.
3. Squat at a steady tempo. Reps count when you sit and then stand again.
4. **Audio** speaks occasional cues. **Reset reps** clears the counter. **Stop** releases the camera.

Angles are rough on-screen estimates from the pose overlay. They change with camera angle and are not readings.

Pose runs in the browser. Video is not uploaded by this page.

Hobby project. No clinic claims.
