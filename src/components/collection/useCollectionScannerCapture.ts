import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { ScannerFrame } from "@/lib/collectionScanner.types";
import { CollectionScannerClient } from "./collectionScannerClient";
import { CollectionScannerOcr } from "./collectionScannerOcr";

interface CaptureOptions {
  continuous: boolean;
  paused: boolean;
  set: string;
  onFrame: (
    frame: ScannerFrame,
    mode: "still" | "live",
    ocr: CollectionScannerOcr,
    current: () => boolean,
    fromPhoto: boolean,
  ) => Promise<void>;
  onInterrupt: () => void;
}

interface CaptureResources {
  stream?: MediaStream;
  client?: CollectionScannerClient;
  ocr?: CollectionScannerOcr;
  starting?: boolean;
  scanning?: Promise<void>;
  stillQueued?: boolean;
}

function cameraError(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Camera access was denied. Allow it in settings or use a photo.";
  }
  if (error instanceof DOMException && error.name === "NotFoundError") {
    return "No camera is available. Use a photo or search for the card.";
  }
  return "Couldn't start the camera. Use a photo or search for the card.";
}

export function useCollectionScannerCapture(options: CaptureOptions) {
  const { continuous, paused } = options;
  const config = useRef(options);
  const generation = useRef(0);
  useLayoutEffect(() => {
    const previous = config.current;
    if (
      previous.set !== options.set ||
      previous.paused !== options.paused ||
      previous.continuous !== options.continuous
    )
      generation.current++;
    config.current = options;
  }, [options]);
  const video = useRef<HTMLVideoElement>(null);
  const resources = useRef<CaptureResources>({});
  const [camera, setCamera] = useState<"off" | "starting" | "live">("off");
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [takingPhoto, setTakingPhoto] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const release = useCallback(() => {
    const current = resources.current;
    resources.current = {};
    for (const track of current.stream?.getTracks() ?? []) track.stop();
    if (video.current) video.current.srcObject = null;
    current.ocr?.dispose();
    current.client?.dispose();
    config.current.onInterrupt();
  }, []);

  const stop = useCallback(() => {
    release();
    setCamera("off");
    setProgress(null);
    setTakingPhoto(false);
  }, [release]);

  useEffect(() => {
    function onVisibility() {
      if (document.hidden) stop();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
      release();
    };
  }, [release, stop]);

  const attachVideo = useCallback(
    (element: HTMLVideoElement | null) => {
      video.current = element;
      const active = resources.current;
      if (!element || !active.stream) return;
      element.srcObject = active.stream;
      void element.play().catch((cause) => {
        if (resources.current !== active) return;
        stop();
        setError(cameraError(cause));
      });
    },
    [stop],
  );

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia || camera !== "off") return;
    const active = resources.current;
    if (active.starting) return;
    active.starting = true;
    setCamera("starting");
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      if (resources.current !== active || document.hidden) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      active.stream = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener(
          "ended",
          () => {
            if (resources.current !== active) return;
            stop();
            setError("The camera disconnected. Restart it or use a photo.");
          },
          { once: true },
        );
      }
      setCamera("live");
    } catch (cause) {
      if (resources.current !== active) return;
      stop();
      setError(cameraError(cause));
    } finally {
      active.starting = false;
    }
  }

  const take = useCallback(
    async (mode: "live" | "still", file?: File): Promise<void> => {
      const active = resources.current;
      const { set, paused: isPaused, continuous: isContinuous, onFrame } = config.current;
      if (isPaused || document.hidden || (mode === "live" && !isContinuous)) return;
      const element = video.current;
      if (!file && (!element || element.readyState < 2 || !element.videoWidth)) return;
      if (active.stillQueued) return;
      if (active.scanning && mode === "live") return;
      const version = generation.current;
      if (mode === "still") {
        setTakingPhoto(true);
        setError(null);
        if (active.scanning) {
          active.stillQueued = true;
          await active.scanning;
          active.stillQueued = false;
          if (resources.current !== active) return;
          if (generation.current !== version) {
            setTakingPhoto(false);
            return;
          }
        }
      }
      let finish!: () => void;
      active.scanning = new Promise((resolve) => {
        finish = resolve;
      });
      let bitmap: ImageBitmap | undefined;
      let footer: ImageBitmap | undefined;
      let stage: "load" | "decode" | "scan" = "decode";
      const current = () =>
        resources.current === active &&
        generation.current === version &&
        !(mode === "live" && active.stillQueued);
      try {
        if (file) {
          if (file.size > 25 * 1024 * 1024) {
            setError("Choose a photo smaller than 25 MB.");
            return;
          }
          bitmap = await createImageBitmap(file);
          const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
          if (scale < 1) {
            const original = bitmap;
            bitmap = await createImageBitmap(original, {
              resizeWidth: Math.max(1, Math.round(original.width * scale)),
              resizeHeight: Math.max(1, Math.round(original.height * scale)),
              resizeQuality: "high",
            });
            original.close();
          }
        } else if (element?.videoWidth && element.readyState >= 2) {
          const { videoWidth, videoHeight, clientWidth, clientHeight } = element;
          if (!clientWidth || !clientHeight) return;
          const aspect = clientWidth / clientHeight;
          const width = Math.min(videoWidth, Math.round(videoHeight * aspect));
          const height = Math.min(videoHeight, Math.round(videoWidth / aspect));
          bitmap = await createImageBitmap(
            element,
            Math.floor((videoWidth - width) / 2),
            Math.floor((videoHeight - height) / 2),
            width,
            height,
          );
        }
        if (!bitmap || !current()) return;
        stage = "load";
        if (!active.client) {
          setProgress({ loaded: 0, total: 0 });
          active.client = new CollectionScannerClient();
          const { ocr, savedForOffline } = await active.client.load((loaded, total) => {
            if (resources.current === active) setProgress({ loaded, total });
          });
          if (resources.current !== active) return;
          active.ocr = new CollectionScannerOcr(ocr);
          if (!savedForOffline) {
            toast.warning("Scanner data couldn't be saved. You may need to download it again.", {
              id: "collection-scanner-cache",
            });
          }
          setProgress(null);
        }
        if (!current()) return;
        stage = "scan";
        const response = await active.client.scan(bitmap, set, mode);
        bitmap = undefined;
        footer = response.footer;
        if (current() && active.ocr) await onFrame(response, mode, active.ocr, current, !!file);
      } catch {
        if (resources.current !== active) return;
        stop();
        setError(
          stage === "load"
            ? "Couldn't load the scanner data. Try again online or search for the card."
            : stage === "decode"
              ? "Couldn't read that image. Try a JPEG or PNG photo."
              : "Couldn't scan the card. Try again or search for it.",
        );
      } finally {
        bitmap?.close();
        footer?.close();
        finish();
        if (resources.current === active) {
          active.scanning = undefined;
          if (mode === "still") setTakingPhoto(false);
        }
      }
    },
    [stop],
  );

  useEffect(() => {
    if (camera !== "live" || !continuous || paused) return;
    const timer = window.setInterval(() => void take("live"), 350);
    return () => window.clearInterval(timer);
  }, [camera, continuous, paused, take]);

  return { video: attachVideo, camera, progress, takingPhoto, error, startCamera, stop, take };
}
