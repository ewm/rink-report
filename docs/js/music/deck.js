/**
 * One player in front of two: song files on the phone and Apple Music.
 *
 * The board talks to this and never needs to know where a song comes
 * from. A song with source "apple" goes to Apple Music; everything else
 * plays from its file. Only one of the two is ever making sound.
 */

import { SWITCH_FADE } from "./player.js";

export class Deck {

  /**
   * @param {object} file the FilePlayer
   * @param {object} apple the ApplePlayer
   */
  constructor(file, apple) {
    this.file = file;
    this.apple = apple;
  }

  /**
   * What is playing right now, or null.
   *
   * @returns {object | null}
   */
  get now() {
    return this.apple.now || this.file.now;
  }

  /**
   * The player that is making sound (the file player when it's quiet).
   *
   * @returns {object}
   */
  active() {
    return this.apple.now ? this.apple : this.file;
  }

  /**
   * Unlocks iPhone audio. Must run inside a tap.
   */
  unlock() {
    this.file.unlock();
    this.apple.unlock();
  }

  /**
   * Plays a song on the player it belongs to, fading the other one out
   * first if it has something on.
   *
   * @param {{id: string, name: string, source?: string}} song
   * @param {number} start seconds into the song to begin
   * @param {number} length seconds to play before fading, 0 = to the end
   * @param {string} label what to show as the moment
   * @returns {Promise<void>}
   */
  async play(song, start, length, label) {
    const target = song.source === "apple" ? this.apple : this.file;
    const other = target === this.apple ? this.file : this.apple;

    if (other.now) {
      await other.fadeOut(SWITCH_FADE, other.token);
    }

    await target.play(song, start, length, label);
  }

  /**
   * Fast fade, for the puck drop.
   *
   * @returns {Promise<void>}
   */
  async stop() {
    await this.active().stop();
  }

  /**
   * Seconds into the current song.
   *
   * @returns {number}
   */
  position() {
    return this.active().position();
  }

  /**
   * Length of the current song in seconds, or 0 when unknown.
   *
   * @returns {number}
   */
  duration() {
    return this.active().duration();
  }
}
