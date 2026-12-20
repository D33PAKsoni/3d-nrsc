# Outreach Grounds 4 test results

## Time to the start buttons

Three alternating loads of each build ran in a fresh private WebKitGTK 2.54.3 browser window on Linux with software WebGL. The local HTTP test server limited aggregate response data to 2,000,000 bytes per second (16 Mbit/s) and added 60 ms before each response body. Both builds used the same static server with no HTTP compression, so the results include the full source modules. The updated build includes precompressed binary packs.

| Measure | Supplied build | Updated build |
|---|---:|---:|
| Run 1 | 26.581 s | 5.384 s |
| Run 2 | 26.261 s | 4.999 s |
| Run 3 | 26.875 s | 4.790 s |
| Median | 26.581 s | 4.999 s |
| HTTP response bodies at readiness | 42.43 MB | 5.70 MB |
| Triangles in first rendered view | 171,112 | 131,322 |

The median wait fell by 81.2% and initial response body size fell by 86.6%. The test measured time from navigation to the game's diagnostics becoming available immediately after it displayed both start buttons, sampled every 50 ms. Response totals use browser resource timing, include a small test script and exclude headers. MB means 1,000,000 bytes.

High-detail plants arrive after entry. Nine critical data and texture packs account for 4.05 MB. The campus pack is 2.71 MB and the explorer is 0.64 MB. The rest of the initial transfer includes the page, map, styles and JavaScript. No critical pack was requested twice. Optional downloads will increase network traffic during play.

These results compare the supplied and updated games. Actual timing depends on hardware, graphics driver, browser, cache and host. The external reference game's six-stage loading screen and retry flow were visible, but the remote browser could not create its WebGL context. No timing or movement comparison with that game is claimed.

## Checks

- All 28 Node tests passed. They cover navigation, motion, planted ankles on the shipped skeleton, stopping, pivots, jumps, camera input, cheat codes, roofs, buggy steering and suspension, hand placement, collisions, pack integrity and startup request reuse.
- WebKit gameplay checks covered walking, jumping, landing, boarding, driving, steering, leaving the buggy, selfie mode, flight, rain, the cosmic sky and the switch to high-detail palm trees.
- A temporary extra prop in a separate test copy stayed out of the initial network requests, appeared near its position and was removed from the scene when distant. The test prop is excluded from this release.
- A local server check confirmed compressed text, unaltered binary packs, long-lived cache headers for hashed assets and HTTP 304 responses to matching conditional requests.
- The included project uses the same externally supplied campus and character. No public deployment was made. Actual Windows launcher execution and live CDN performance remain untested.
