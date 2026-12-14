import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

export function packageUpdate(app, version, output, notes, publicKey) {
  const archive = `Fangcun_${version}_aarch64.app.tar.gz`;
  const file = path.join(output, archive);
  // Keep the build machine's account name out of the public archive headers.
  execFileSync("tar", ["--uid", "0", "--gid", "0", "--uname", "root", "--gname", "wheel",
    "--no-xattrs", "-czf", file, "-C", path.dirname(app), path.basename(app)], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  const key = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || path.join(os.homedir(), ".tauri/fangcun-updater.key");
  execFileSync("node_modules/.bin/tauri", ["signer", "sign", "-f", key, file], {
    env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "" },
    stdio: "ignore",
  });
  const signature = fs.readFileSync(file + ".sig", "utf8").trim();
  // Minisign embeds an eight-byte key ID after the algorithm identifier.
  const keyId = (encoded) => Buffer.from(Buffer.from(encoded, "base64").toString().split("\n")[1], "base64").subarray(2, 10);
  if (keyId(signature).length !== 8 || !keyId(signature).equals(keyId(publicKey))) throw new Error("Updater signing key mismatch");
  const url = `https://github.com/BIT-Penry/fangcun/releases/download/v${version}/${archive}`;
  fs.writeFileSync(path.join(output, "latest.json"), JSON.stringify({
    version, notes, pub_date: new Date().toISOString(), platforms: { "darwin-aarch64": { signature, url } },
  }, null, 2) + "\n");
  return [archive, archive + ".sig", "latest.json"];
}
