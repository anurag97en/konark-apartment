# Connect the Hikvision cameras

You need a computer in the building that stays on, such as the guard's PC or a Raspberry Pi, on the same network as the recorder.

1. Install **Node.js** (version 20 or newer) from https://nodejs.org.
2. On the Hikvision recorder, add a user named `viewer` with only **Live View** permission. Do not use the admin account.
3. Copy this folder to the computer. Copy `settings.example.json` and name the copy `settings.json`.
4. In the app, open **Gate**, then **Cameras**, then **Connect cameras**. Paste the key into `helperKey`.
5. Fill in `app` with the app's web address, and `recorder` with the recorder's address, user and password.
6. Under `cameras`, give each camera its name and its channel number on the recorder.
7. Open a terminal in this folder and check the pictures:

   ```sh
   node konark-camera-helper.mjs --test
   ```

   Each camera should say OK.
8. Start it, and leave it running:

   ```sh
   node konark-camera-helper.mjs
   ```

To start it by itself when the computer turns on, use Task Scheduler on Windows or a systemd service on Linux.

If a camera has its own address instead of going through a recorder, put `"address"`, `"user"` and `"password"` on that camera's line with `"channel": 1`.

**Do not open a port on the router for the recorder.** The helper only makes outgoing connections, so it is not needed, and recorders that can be reached from the internet are often attacked.
