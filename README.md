# Face scanner

Real-time 3D face scanner that runs entirely in the browser. It uses MediaPipe Face Landmarker for 478 face points and Three.js for the 3D view.

- **Full scan**: one take. Follow the prompts (look straight, turn left, right, up, down) and it builds a full head with your face textured from every angle.
- **Live camera**: tracks your face in real time.
- **Take selfie / Choose photo**: scan from photos and average several angles.
- **Download**: a zip with `face.glb`, `face.obj` + texture and `landmarks.json` for Blender.

Hosted with GitHub Pages. Everything (models, libraries) is in this repo, nothing is sent to a server.
