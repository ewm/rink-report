/**
 * Apple Music for the music board: linking the account, reading playlists,
 * and a player with the same methods as FilePlayer.
 *
 * Built on Apple's MusicKit on the Web, version 3. Version 3 matters: it
 * can start a song at a set second (setQueue with startTime), where older
 * versions started at 0:00 and jumped.
 *
 * Needs a developer key from a paid Apple Developer account, set in the
 * team's config.js as appleMusic.token. With no key, nothing here loads.
 *
 * Not yet run against real Apple Music (no key exists yet). The tests use
 * a stand-in for MusicKit, so the calls below follow Apple's docs and
 * forum answers but are unproven on a phone.
 */

import { SWITCH_FADE, STOP_FADE, END_FADE } from "./player.js";

const SCRIPT_URL = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";

/** Songs asked for per request. 100 is the most Apple allows. */
const PAGE_SIZE = 100;

/** Stops a runaway paging loop: 20 pages is 2,000 songs. */
const MAX_PAGES = 20;

/** Milliseconds between volume steps during a fade. */
const FADE_STEP = 50;

let kit = null;
let kitPromise = null;

/**
 * The team's Apple Music settings from config.js.
 *
 * @returns {{token: string, playlist: string}}
 */
export function appleConfig() {
  const cfg = (window.RINK_CONFIG && window.RINK_CONFIG.appleMusic) || {};

  return {
    token: String(cfg.token || "").trim(),
    playlist: String(cfg.playlist || "").trim()
  };
}

/**
 * The MusicKit instance, or null before loadKit() has finished.
 *
 * @returns {object | null}
 */
export function getKit() {
  return kit;
}

/**
 * Whether this phone is signed in to Apple Music for this page.
 *
 * @returns {boolean}
 */
export function isLinked() {
  return Boolean(kit && kit.isAuthorized);
}

/**
 * Loads Apple's script and hands it the developer key. Safe to call more
 * than once; a failed load can be tried again.
 *
 * @param {string} token the developer key from config.js
 * @returns {Promise<object>} the MusicKit instance
 */
export function loadKit(token) {
  if (kitPromise) {
    return kitPromise;
  }

  kitPromise = loadScript()
    .then(() => configure(token))
    .catch((e) => {
      kitPromise = null;
      throw e;
    });

  return kitPromise;
}

/**
 * Adds Apple's script to the page and waits for it to be ready.
 *
 * @returns {Promise<void>}
 */
function loadScript() {
  if (window.MusicKit) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");

    script.src = SCRIPT_URL;
    script.async = true;

    script.onerror = () => {
      script.remove();
      reject(new Error("Couldn't reach Apple Music. Check the phone's signal, then tap Link Apple Music again."));
    };

    // Apple fires this once MusicKit is ready to be configured.
    document.addEventListener("musickitloaded", () => resolve(), { once: true });

    document.head.appendChild(script);
  });
}

/**
 * Gives MusicKit the developer key.
 *
 * @param {string} token
 * @returns {Promise<object>} the MusicKit instance
 */
async function configure(token) {
  try {
    await window.MusicKit.configure({
      developerToken: token,
      app: { name: "Rink Music", build: "1" }
    });
  } catch (e) {
    throw new Error("Apple turned down the key in config.js (appleMusic.token). Keys last 6 months at most, so check whether it ran out.");
  }

  kit = window.MusicKit.getInstance();

  return kit;
}

/**
 * Signs in to Apple Music. Apple opens its own sign-in window, so this
 * must run inside a tap.
 *
 * @returns {Promise<void>}
 */
export async function link() {
  if (!kit) {
    throw new Error("Apple Music is still loading. Give it a few seconds and tap Link Apple Music again.");
  }

  try {
    await kit.authorize();
  } catch (e) {
    throw new Error("The Apple Music sign-in didn't finish. Tap Link Apple Music to try again.");
  }

  if (!kit.isAuthorized) {
    throw new Error("The Apple Music sign-in didn't finish. Tap Link Apple Music to try again.");
  }
}

/**
 * Signs this page out of Apple Music. Songs already on the board stay.
 *
 * @returns {Promise<void>}
 */
export async function unlink() {
  if (kit) {
    await kit.unauthorize();
  }
}

/**
 * Reads every row from an Apple Music list, following "next" links.
 *
 * @param {string} path an Apple Music API path, like /v1/me/library/playlists
 * @returns {Promise<Array>} the raw rows
 */
async function readAll(path) {
  const rows = [];
  let next = path;
  let params = { limit: PAGE_SIZE };

  for (let page = 0; next && page < MAX_PAGES; page++) {
    const response = await kit.api.music(next, params);
    const body = (response && response.data) || {};

    rows.push(...(body.data || []));

    // A "next" link already carries its own limit and offset.
    next = body.next || null;
    params = undefined;
  }

  return rows;
}

/**
 * The playlists in the signed-in person's library. The team's playlist
 * (appleMusic.playlist in config.js) is moved to the top.
 *
 * @returns {Promise<Array<{id: string, name: string}>>}
 */
export async function playlists() {
  const wanted = appleConfig().playlist.toLowerCase();

  let rows;

  try {
    rows = await readAll("/v1/me/library/playlists");
  } catch (e) {
    throw new Error("Couldn't read your Apple Music playlists. Check the signal and try again.");
  }

  const list = rows.map((r) => ({
    id: r.id,
    name: (r.attributes && r.attributes.name) || "Untitled playlist"
  }));

  const isTeam = (p) => wanted !== "" && p.name.toLowerCase() === wanted;

  return list.filter(isTeam).concat(list.filter((p) => !isTeam(p)));
}

/**
 * The songs in one playlist, in playlist order.
 *
 * @param {string} playlistId
 * @returns {Promise<Array<{appleId: string, name: string, artist: string, seconds: number}>>}
 */
export async function playlistSongs(playlistId) {
  let rows;

  try {
    rows = await readAll("/v1/me/library/playlists/" + encodeURIComponent(playlistId) + "/tracks");
  } catch (e) {
    throw new Error("Couldn't read that playlist from Apple Music. Check the signal and try again.");
  }

  return rows.map(trackToSong).filter((s) => s.appleId);
}

/**
 * Turns one Apple Music track row into the board's song fields.
 *
 * @param {object} row
 * @returns {{appleId: string, name: string, artist: string, seconds: number}}
 */
function trackToSong(row) {
  const a = row.attributes || {};
  const play = a.playParams || {};

  return {
    // The catalog id plays for anyone with a subscription; the library id
    // is the fallback for songs Apple doesn't sell (uploads).
    appleId: String(play.catalogId || play.id || row.id || ""),
    name: a.name || "Untitled",
    artist: a.artistName || "",
    seconds: a.durationInMillis ? a.durationInMillis / 1000 : 0
  };
}

export class ApplePlayer {

  /**
   * @param {(state: object) => void} onChange called whenever what's playing changes
   */
  constructor(onChange) {
    this.onChange = onChange;

    // Bumped on every play/stop so an old timer can't touch a newer song.
    this.token = 0;
    this.endTimer = null;
    this.rampTimer = null;

    this.now = null;
    this.wired = false;

    // True while a new song is being queued, when Apple reports the old
    // song as ended. Those reports are ignored.
    this.switching = false;
  }

  /**
   * Nothing to unlock: MusicKit handles its own audio.
   */
  unlock() {}

  /**
   * Plays a song from its hook. Fades out whatever is playing first.
   *
   * @param {{id: string, name: string, appleId: string}} song
   * @param {number} start seconds into the song to begin
   * @param {number} length seconds to play before fading, 0 = to the end
   * @param {string} label what to show as the moment (e.g. "Whistle", "#12")
   * @returns {Promise<void>}
   */
  async play(song, start, length, label) {
    if (!isLinked()) {
      throw new Error("Apple Music isn't linked on this phone. Open Setup and tap Link Apple Music.");
    }

    this.wire();

    const token = ++this.token;

    clearTimeout(this.endTimer);

    if (this.now) {
      await this.ramp(0, SWITCH_FADE);

      if (token !== this.token) {
        return;
      }
    }

    this.switching = true;

    try {
      this.setVolume(1);

      await kit.setQueue({
        song: song.appleId,
        startTime: start,
        startPlaying: true
      });
    } catch (e) {
      // The old song was faded to silence but is still running; end it.
      Promise.resolve()
        .then(() => kit.stop())
        .catch(() => {});

      this.now = null;
      this.onChange(null);

      throw new Error("Apple Music wouldn't start it (" + (e && e.message ? e.message : "no reason given") + ").");
    } finally {
      this.switching = false;
    }

    if (token !== this.token) {
      return;
    }

    this.now = { song, label, start, length, startedAt: Date.now() };
    this.onChange(this.now);

    if (length > 0) {
      this.endTimer = setTimeout(() => this.fadeOut(END_FADE, token), length * 1000);
    }
  }

  /**
   * Plays a song at full length, for finding the hook in Setup.
   *
   * @param {object} song
   * @param {number} [from] seconds to start at
   * @returns {Promise<void>}
   */
  async preview(song, from) {
    await this.play(song, from || 0, 0, "Setup");
  }

  /**
   * Fast fade, for the puck drop.
   *
   * @returns {Promise<void>}
   */
  async stop() {
    await this.fadeOut(STOP_FADE, this.token);
  }

  /**
   * Fades the current song out and stops it.
   *
   * @param {number} seconds
   * @param {number} token only acts if no newer song has started
   * @returns {Promise<void>}
   */
  async fadeOut(seconds, token) {
    if (token !== this.token || !this.now) {
      return;
    }

    await this.ramp(0, seconds);
    this.finish(token);
  }

  /**
   * Seconds into the current song, for "Mark hook here".
   *
   * @returns {number}
   */
  position() {
    return (kit && kit.currentPlaybackTime) || 0;
  }

  /**
   * Length of the current song in seconds, or 0 when unknown.
   *
   * @returns {number}
   */
  duration() {
    if (kit && kit.currentPlaybackDuration > 0) {
      return kit.currentPlaybackDuration;
    }

    return (this.now && this.now.song.seconds) || 0;
  }

  /**
   * Stops Apple Music and clears the playing state.
   *
   * @param {number} token
   */
  finish(token) {
    if (token !== this.token || !this.now) {
      return;
    }

    clearTimeout(this.endTimer);
    clearInterval(this.rampTimer);

    Promise.resolve(kit.stop()).catch(() => {});

    this.now = null;
    this.onChange(null);
  }

  /**
   * Sets Apple Music's volume. Whether iPhone Safari obeys this is not
   * known yet; if it doesn't, a fade becomes a short wait and then a stop.
   *
   * @param {number} level 0 to 1
   */
  setVolume(level) {
    try {
      kit.volume = level;
    } catch (e) {
      // A phone that refuses the volume change still stops on time.
    }
  }

  /**
   * Moves the volume to a level over a number of seconds, in small steps.
   *
   * @param {number} to 0 to 1
   * @param {number} seconds
   * @returns {Promise<void>}
   */
  ramp(to, seconds) {
    clearInterval(this.rampTimer);

    const from = typeof kit.volume === "number" ? kit.volume : 1;
    const steps = Math.max(1, Math.round((seconds * 1000) / FADE_STEP));
    let step = 0;

    return new Promise((resolve) => {
      this.rampTimer = setInterval(() => {
        step++;
        this.setVolume(from + ((to - from) * step) / steps);

        if (step >= steps) {
          clearInterval(this.rampTimer);
          resolve();
        }
      }, FADE_STEP);
    });
  }

  /**
   * Listens, once, for Apple Music saying a song played to its end.
   */
  wire() {
    if (this.wired) {
      return;
    }

    this.wired = true;

    kit.addEventListener("playbackStateDidChange", (event) => {
      const states = window.MusicKit.PlaybackStates || {};
      const over = event.state === states.ended || event.state === states.completed;

      if (over && !this.switching) {
        clearTimeout(this.endTimer);
        this.now = null;
        this.onChange(null);
      }
    });
  }
}
