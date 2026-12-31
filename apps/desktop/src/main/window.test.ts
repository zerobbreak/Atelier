import { describe, expect, it } from "vitest";
import { drawWindowOptions, isAppUrl, isTrustedSender, resolveAppLocation, windowOptions } from "./window.ts";

describe("windowOptions", () => {
  const opts = windowOptions("/preload.js");

  it("sets the security flags", () => {
    expect(opts.webPreferences).toMatchObject({
      preload: "/preload.js",
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    });
  });

  it("sets size and background", () => {
    expect(opts).toMatchObject({ width: 1280, height: 820, minWidth: 1024, minHeight: 700, backgroundColor: "#F6F4EE" });
  });
});

const INDEX = "/app/out/renderer/index.html";
const packaged = resolveAppLocation({ isPackaged: true, rendererUrlEnv: "http://localhost:5173", indexPath: INDEX });
const dev = resolveAppLocation({ isPackaged: false, rendererUrlEnv: "http://localhost:5173", indexPath: INDEX });

describe("resolveAppLocation", () => {
  it("ignores ELECTRON_RENDERER_URL when packaged", () => {
    expect(packaged.devServerUrl).toBeUndefined();
    expect(isAppUrl("http://localhost:5173/", packaged)).toBe(false);
  });
  it("honours it when not packaged", () => {
    expect(dev.devServerUrl).toBe("http://localhost:5173");
    expect(isAppUrl("http://localhost:5173/x", dev)).toBe(true);
    expect(isAppUrl("https://evil.example", dev)).toBe(false);
  });
});

describe("isAppUrl (packaged)", () => {
  const index = packaged.indexUrl;
  it("accepts exactly the app index, ignoring hash and query", () => {
    expect(isAppUrl(index, packaged)).toBe(true);
    expect(isAppUrl(index + "#x", packaged)).toBe(true);
    expect(isAppUrl(index + "?a=1", packaged)).toBe(true);
  });
  it("rejects any other file: URL and non-URLs", () => {
    expect(isAppUrl("file:///C:/Users/x/Downloads/evil.html", packaged)).toBe(false);
    expect(isAppUrl("file:///app/out/renderer/other.html", packaged)).toBe(false);
    expect(isAppUrl("https://evil.example", packaged)).toBe(false);
    expect(isAppUrl("garbage", packaged)).toBe(false);
  });
});

describe("isTrustedSender", () => {
  const main = {};
  it("trusts the main frame showing the app", () => {
    expect(isTrustedSender({ sender: { mainFrame: main }, senderFrame: Object.assign(main, { url: packaged.indexUrl }) }, packaged)).toBe(true);
  });
  it("rejects a sub frame, a foreign url, and a missing frame", () => {
    const sub = { url: packaged.indexUrl };
    expect(isTrustedSender({ sender: { mainFrame: {} }, senderFrame: sub }, packaged)).toBe(false);
    const evil = { url: "file:///C:/evil.html" };
    expect(isTrustedSender({ sender: { mainFrame: evil }, senderFrame: evil }, packaged)).toBe(false);
    expect(isTrustedSender({ sender: { mainFrame: main }, senderFrame: null }, packaged)).toBe(false);
  });
});

describe("drawWindowOptions", () => {
  const app = windowOptions("/preload.js");
  const draw = drawWindowOptions("/preload.js");

  it("uses the app window's own webPreferences (sandbox, context isolation, no node, the same preload) and only adds offscreen drawing", () => {
    expect(draw.webPreferences).toEqual({ ...app.webPreferences, offscreen: true });
    expect(draw.webPreferences).toMatchObject({ preload: "/preload.js", contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true });
  });

  it("is never shown and stays out of the taskbar", () => {
    expect(draw).toMatchObject({ show: false, skipTaskbar: true });
  });
});
