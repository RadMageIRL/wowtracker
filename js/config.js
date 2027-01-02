// The addresses the footer and Share use. They live here so publishing means editing one file:
// nothing else in the code names a project address. A link set to null is left out of the footer.
(function (root) {
  'use strict';

  const Config = {
    /** The address Share passes along (the canonical one). null: the address the page was opened at. */
    shareUrl: 'https://radmagelabs.com/wow/',
    /**
     * Where news.json next to the page passes Blizzard's news list through: RadMage Labs (a Vercel
     * rewrite) and the local tools/serve.mjs. Anywhere else (GitHub Pages, a file opened from disk)
     * the page does not ask for it, because nothing would answer; Latest news links to Blizzard News.
     */
    newsHosts: ['radmagelabs.com', '127.0.0.1', 'localhost'],
    /**
     * The editions of the game this page can show, the default first. Each has its own dataset (built
     * from data/<source>.source.json into `file`, which sets window[`data`]); the page shows one per load.
     */
    editions: [
      { id: 'retail', name: 'Retail', short: 'Retail', title: 'World of Warcraft (Retail)', source: 'events', file: 'events-data.js', data: 'WOW_DATA' },
      { id: 'forever', name: 'Forever', short: 'WoW: Forever', title: 'World of Warcraft: Forever', source: 'forever', file: 'forever-data.js', data: 'WOW_DATA_FOREVER' },
    ],
    links: {
      labs: 'https://radmagelabs.com/',
      /** The page with the overlays of all my trackers. */
      streamerTools: 'https://radmagelabs.com/streamer-tools/',
      github: 'https://github.com/RadMageIRL/wowtracker',
      /** Where feedback goes: the repository's Issues page. */
      feedback: 'https://github.com/RadMageIRL/wowtracker/issues',
      coffee: 'https://buymeacoffee.com/radmageirl',
    },
  };

  if (typeof module === 'object' && module.exports) module.exports = Config;
  else root.WoWConfig = Config;
})(typeof globalThis !== 'undefined' ? globalThis : this);
