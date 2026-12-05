# CollectorVision collection scanner

## Outcome and scope

A signed-in user selects **Scan cards** in **My Collection** to open the full-screen scanner. Default builds support manual printing search, review, and save. In an approved recognition build, the user can select **Start camera** and present one card at a time. Continuous scan queues each presentation once, including uncertain matches that need review. **Finish scanning** stops capture for printing, finish, condition, and quantity review. Save the reviewed cards in one collection batch or create a deck draft without changing the collection. Camera frames stay on the device.

The **Preview** panel sits above the scan list and starts on the newest scan. Hover over or focus a row to preview its printing. Select the row to edit it or resolve an uncertain match.

In a scan's details, choose **Change printing** to compare paper editions by artwork, set, and collector number. The current printing is marked. Edit the copy's finish, condition, and quantity under **Copy details**.

The scanner is available on web and in desktop, iOS, and Android builds. Camera and photo recognition require the explicit build opt-in described below. In those builds, use continuous camera capture where the browser or WebView supports it, or use a photo if live capture is unavailable. Manual search by name or printing code does not require the pack. A cached pack supports offline recognition, but exact-printing lookup and account sync may still need a network connection.

My Collection records name, set code, collector number, foil or non-foil finish, optional condition, and quantity. Copies of the same printing and finish with different conditions stay on separate rows. Collection CSVs preserve condition. A deck draft keeps the printing and finish, not the condition. Keep original ManaBox CSVs for fields Manabrew doesn't track, including language, binders, purchase price, and etched foil as a separate finish.

After saving, use **Edit** on a printing in **My Collection** to change the finish or condition for one or more copies. Copies move to the matching finish and condition row if one already exists.

## 1. Prove the recognizer and pin its assets

- Start with the [CollectorVision browser worker](https://github.com/HanClinto/CollectorVision/tree/main/examples/web_scanner), not its Python demo or hosted applet UI. It already detects corners with Cornelius, straightens the crop, embeds it with Milo, and searches a packed FP16 catalog. Use ONNX Runtime Web with WASM as the baseline. The [upstream architecture notes](https://github.com/HanClinto/CollectorVision/blob/main/examples/web_scanner/ARCHITECTURE.md) document unreliable WebGPU results on Android ARM; don't enable it for this release.
- Pin the upstream source revision, ORT version, detector and embedder revisions, compatible catalog snapshot, and their hashes. Use the Scryfall MTG catalog, which returns printing UUIDs. The [catalog feed](https://github.com/HanClinto/CollectorVisionCatalog/blob/main/catalog-feed-v2.json) lists an English-first paper catalog of about 36 MB compressed. The [model registry](https://github.com/HanClinto/CollectorVision/blob/main/collector_vision/data/model_registry.json) adds about 10 MB for weights, before ORT. Measure peak memory as well as transfer size; lazy loading does not make the decoded catalog smaller.
- Review the [upstream license](https://github.com/HanClinto/CollectorVision/blob/main/COMMERCIAL_LICENSE.md), both model cards ([Cornelius](https://huggingface.co/HanClinto/cornelius), [Milo](https://huggingface.co/HanClinto/milo)), and [Scryfall's data and image terms](https://scryfall.com/docs/api#use-of-scryfall-data-and-images) before distributing the pack. Manabrew and the upstream code and weights have AGPL licensing paths. Preserve notices and corresponding source, including any worker patches and the pack build recipe. Confirm catalog redistribution separately; the code license does not settle rights to the data. Do not ship a mirrored pack until that review is complete.
- Use a versioned same-origin asset pack for the web, with the manifest pointing to immutable, checksummed artifacts. Write a reproducible staging step for CI and self-hosted builds; keep weights, catalog blobs, and generated ORT assets out of Git. Cache the validated pack in IndexedDB using its manifest version. Open the scanner without blocking the rest of the app; show first-download progress and allow cancel. Never activate a partially downloaded version or mix a new embedder with old vectors. Keep the last good version until the new one is ready, then prune obsolete packs. If the browser denies storage or evicts the cache, explain that recognition assets need to be loaded again; manual add must still work.
- Run a small, labeled photo comparison before wiring the UI. Measure candidate recall, exact-printing accuracy, cold load, warm inference, and memory on an iPhone and a midrange Android phone. Record the pack revision and starting thresholds. If the full catalog is too slow or large on either phone, measure a selected-set pack before making continuous full-catalog scanning a release promise.

## 2. Connect the worker and resolve exact printings

| Area                                                                                        | Intended change                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [My Collection](../src/views/MyCollection.tsx)                                              | Add a lazy-loaded scanner entry next to Import. Follow the existing sign-in and collection-loading gates.                                                                                                                                                                                  |
| `src/components/collection/`                                                                | Own the camera and session UI, candidate review, set lock, finish and quantity, and manual exact-printing search. Reuse the collection search and the existing [printing picker](../src/components/editor/CardPrintingPicker.tsx) where their contracts fit.                               |
| `src/workers/`                                                                              | Adapt the upstream worker only where needed. Accept a transferred `ImageBitmap`, a frame ID, capture mode, and optional set lock. Return card presence, ranked distinct printing candidates, scores, and timing. Keep ORT, perspective correction, and catalog search off the main thread. |
| [Scryfall client](../src/api/scryfall.ts)                                                   | Reuse `getCardById`, `getCardBySetAndNumber`, and printing lookup. Resolve or enrich on candidate review, never on each video frame.                                                                                                                                                       |
| [Collection key](../src/lib/collection.ts) and [store](../src/stores/useCollectionStore.ts) | Convert reviewed Scryfall printings into `collectionCardKey` entries and pass accumulated increments to `mergeQuantities`.                                                                                                                                                                 |

The upstream demo worker returns one winning UUID and one similarity score. That cannot tell us whether the next printing scored almost as well. Replace its top-one search with a bounded top-five search over distinct Scryfall IDs. Merge the upright and 180-degree results by printing ID, not by Oracle ID or artwork. Rank within a locked set before truncating the list; if the lock yields no plausible match, offer to clear it instead of silently accepting a different set. Use catalog records for names and known metadata; derive compact set membership at pack build time if the pinned records lack it. Keep stable ties deterministic and do not treat similarity as a probability.

Use visual matching to identify older cards and produce choices for modern cards. For ambiguous candidates, run a lazily loaded [Tesseract.js](https://github.com/naptha/tesseract.js) worker on the collector footer of the original-resolution rectified frame, not the 448 px embedding crop. Reuse one OCR worker per session. Accept OCR as corroboration only when an exact Scryfall set and collector number agrees with the visual identity. Keep collector numbers as strings; promo suffixes, hyphens, and special characters are meaningful. Exact OCR can recover a new release missing from the visual catalog if the card is otherwise corroborated or the user confirms the resolved printing. When the evidence is missing or disagrees, show the candidate printings or open manual search. No loose fuzzy match should add inventory.

Foil remains an explicit choice. Scryfall can limit the available finishes but cannot tell which copy is in front of the camera. Condition is an optional manual grade. Treat both faces of a double-faced printing as one inventory identity. If a localized card resolves to the same set and number, store the canonical card name and show that language is not tracked separately. Never substitute another edition just because the catalog lacks that language or printing.

## 3. Build the scan and review session

1. **Open.** Select **Start camera** to request the rear camera, without audio. You can use a photo or find a card manually. The scanner loads its recognition data the first time you capture a frame or open a photo, not when you browse My Collection.
   The scanner fills the viewport before and after **Start camera**, with the scanned count and finish action above the same viewfinder and the set lock below it. Stop the camera without leaving the scanner; use Back to return to My Collection. The set lock opens the Limited set picker, including paper sets without draft boosters. Capture pauses while the picker is open.
2. **Capture.** Keep one inference in flight. Stop the camera on exit or when the app goes into the background. Web and native builds use the same worker.
3. **Queue.** Two consistent frames queue one card. The scanner checks the printing in the background and tells you when to remove the card. Three empty frames rearm capture. To queue a second physical copy without clearing the view, select **Scan another copy**.
4. **Review.** **Finish scanning** keeps the frame already in progress and stops the camera. You can review other cards while printing checks finish. Resolve or remove uncertain printings before saving. The session does not persist or upload photos.
5. **Save.** Aggregate reviewed rows by the existing collection key and submit them once through `mergeQuantities`, with an in-flight guard and a session tied to its starting account. Drop the unsaved session on account change rather than allowing it to target a different user. A save that has already started remains owned by the original account. The store optimistically applies changes and can preserve a failed sync locally. Show that status; do not replay the same additive merge on retry. Reuse the store's pending sync path and distinguish a write that never applied from a pending write. Validate the local persistence failure case before claiming that a batch is kept. This feature inherits the existing versioned snapshot conflict rule: concurrent edits to the same key are not guaranteed to add across devices. Atomic additive cross-device writes would be a separate API contract change.

**Create deck draft** instead saves the reviewed printings, finishes, and counts to a local draft in My Decks and opens the editor. The editor can change the name and format. This action does not touch collection counts.

## 4. Ship and operate it

- Exclude the recognition pack from default web and native builds, including packs already staged in the working tree. Only approved or internal builds may opt in after a rights review for their intended audience. For those builds, assemble the checksum-verified pack and serve it from the app origin with the correct MIME types. Keep downloads off unrelated routes and preserve Forge's cross-origin isolation.
- Refresh the catalog as a complete snapshot. Test each installed build separately. Use WebView capture where supported; photo and manual search do not need live camera permission. No microphone, recording, or gallery-write permission is needed.
- Keep scan instrumentation local during evaluation. If production metrics are approved, use only aggregate durations, failure categories, and counts via the existing privacy-reviewed analytics path. No frames, OCR text, printing IDs, card names, or collection contents in logs, analytics, or error reports.

### Local development

Manual scanner search needs no staging. For private recognition development only, explicitly stage and enable the pack:

```sh
VITE_COLLECTION_SCANNER_PACK=approved yarn stage:collection-scanner
VITE_COLLECTION_SCANNER_PACK=approved yarn web
```

Sign in, open **My Collection → Scan cards**, then select **Start camera** or **Use photo**. No `public/config.js` change is needed. Do not publish the staged files or resulting build without clearance for the intended audience.

Re-stage packs whose manifest still names `.gz` catalog files. Vite labels those files as HTTP gzip, so the browser decodes them before the scanner can check their compressed lengths and hashes. The current pack uses `.bin` paths and declares gzip in the manifest for the scanner to decode after verification.

Stage the pack before starting Vite. If Vite is already running in Docker, restart just `web` after staging. Docker's bind-mount watcher can miss the newly renamed version directory, causing Vite to return the app HTML for asset URLs.

### Deployed web and native builds

Default release builds do not stage or copy `/collection-scanner/`, even if it already exists under `public/`. They retain manual scanner search and review. No catalog redistribution clearance is recorded.

After documenting clearance for the intended audience, set `VITE_COLLECTION_SCANNER_PACK=approved` on the web or native build command. For `Dockerfile.web`, pass `--build-arg VITE_COLLECTION_SCANNER_PACK=approved`. This is the same opt-in for staging, asset copying, and camera/photo recognition. It is not a runtime setting and does not itself grant redistribution rights. See [deployment requirements](DEPLOY.md#collection-scanner-recognition-pack).

Opted-in builds include the versioned pack at `/collection-scanner/`. The staging script pins CollectorVision `5b562f4`, catalog v100, Cornelius 2.12, Milo 1.0, ONNX Runtime Web 1.22.0, Tesseract.js 6.0.1/core 6.0.0, and English `tessdata_fast`. It checks asset hashes and copies notices. ONNX Runtime's MIT license and third-party notices come through jsDelivr's mirror of its official `v1.22.0` source with pinned SHA-256 hashes, not the npm package root. The generated pack stays out of Git. Serve the compressed catalog files without `Content-Encoding: gzip`.

The IndexedDB cache contains model and catalog assets, not scans. An unavailable pack or failed Scryfall lookup leaves manual review available; the ability to recognize offline does not guarantee exact-printing metadata or account sync offline.

[Worker source and license notices](../LICENSE.md#collection-scanner).

## Acceptance and verification

Use a labeled, permission-cleared photo set and a separate physical scanning session. The Teval list is useful as optional ground truth for real cards the maintainer has on hand, not as the entire benchmark. It includes repeated basics, The List numbers such as `PLST C17-11`, stamped and foil promos, and a double-faced Sephiroth. Add old-frame cards without a usable footer, same-art reprints, missing/new catalog entries, localized cards, low light, glare, sleeves, blank backgrounds, and deliberately unreadable shots. Identify ground truth by exact Scryfall printing plus expected finish selection, not by name alone.

| Check                  | Release criterion                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ranking and abstention | On a held-out set of at least 200 labeled captures, report top-five exact-printing recall by group, wrong high-confidence queues, and abstentions. Provisional gate: at least 95% top-five recall for catalog-covered, readable captures and zero wrong high-confidence queues in the held-out run. Keep weak cases in manual review; report uncataloged cards separately. |
| Speed                  | Starting targets on both reference phones: warm capture-to-suggestion p95 under 1.5 s for an unambiguous card and at least 15 correctly added cards/minute on a mixed stack, including review corrections. Report first-load time separately with transfer size and network conditions.                                                                                    |
| Counting               | Holding one card in view, including a brief blur, queues one copy. Showing two copies with a real removal between them queues two. Foil and nonfoil of the same printing stay separate. No duplicate submission from double taps or a failed sync.                                                                                                                         |
| Persistence            | Saved counts survive reload and appear on another signed-in device after sync. Verify pending failure handling and account switch mid-session. Existing CSV imports still work without the scanner assets.                                                                                                                                                                 |
| Cleanup and deployment | No frames leave the device. Camera indicator turns off after close or backgrounding. Denied permission, corrupt/evicted pack, failed lookup, and canceled download leave a usable manual path. Staging web and each target installed build are accepted independently.                                                                                                     |

Use `yarn tsc -b` and scoped lint for the implementation. Run the existing collection store tests if the write path changes and the app build when worker bundling or asset staging changes. Use the labeled photos for a non-UI recognition evaluation; the maintainer owns on-device and visual acceptance. Record device models, browser/WebView versions, pack revision, counts, and timing. These are proposed checks, not measurements from this plan.

### Local verification

An earlier private staging run produced `cv-v100-489a2c57285ac6ad` with 62,014,225 bytes of checked assets. A non-UI WASM run on the pinned upstream Scrying Glass photo ranked the exact printing (`UDS 137`) first at 0.922 similarity. That verifies the model and catalog work together on one fixture; it is not an accuracy or phone performance measurement. These checks do not establish redistribution clearance.

The initial production Vite build generated separate dialog and recognition worker bundles. The fixture did not test camera access or establish device acceptance.

## Sequence and estimate

| Milestone                                 | Estimate for one developer | Exit                                                                                                      |
| ----------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------- |
| Upstream and device spike                 | 2–3 days                   | License/asset decision; reproducible worker and labeled phone baseline.                                   |
| Reviewed capture in My Collection         | 4–6 days                   | Camera and photo path; match and correction; one batch commit behind the staging flag.                    |
| Continuous mode and printing verification | 5–8 days                   | Ranked candidates, OCR corroboration, set lock, reliable rearming, and quality gates.                     |
| Packaging, device acceptance, and rollout | 3–6 days                   | Versioned pack deployment, web release, native camera support only on accepted builds, rollback verified. |

The first useful staging build should take about 1–2 weeks, with 3–5 weeks for a dependable continuous workflow if the browser worker and camera paths hold up. A native frame adapter or a smaller catalog build can extend that estimate. Do not spend that time until the phone baseline shows which constraint is real.
