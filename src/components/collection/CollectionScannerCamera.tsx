import { Camera, ImageUp, Plus, Search, VideoOff } from "lucide-react";
import { useRef, type ChangeEvent, type ReactNode, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ScannerCameraProps {
  video: Ref<HTMLVideoElement>;
  camera: "off" | "starting" | "live";
  cameraAllowed: boolean;
  photoAllowed: boolean;
  captureDisabled: boolean;
  photoDisabled: boolean;
  progress: { loaded: number; total: number } | null;
  busy: boolean;
  finishing: boolean;
  liveStatus: string;
  error: string | null;
  notice: ReactNode;
  settings: ReactNode;
  children: ReactNode;
  onStart: () => void;
  onLookup: () => void;
  onRepeat?: () => void;
  onStop: () => void;
  onCapture: (file: File) => void;
}

export function CollectionScannerCamera({
  video,
  camera,
  cameraAllowed,
  photoAllowed,
  captureDisabled,
  photoDisabled,
  progress,
  busy,
  finishing,
  liveStatus,
  error,
  notice,
  settings,
  children,
  onStart,
  onLookup,
  onRepeat,
  onStop,
  onCapture,
}: ScannerCameraProps) {
  const photos = useRef<HTMLInputElement>(null);
  const live = camera === "live";
  const starting = camera === "starting";

  function takeFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) onCapture(file);
  }

  const status = progress
    ? progress.total > 0
      ? `Loading scanner data… ${Math.round((100 * progress.loaded) / progress.total)}%`
      : "Preparing scanner data…"
    : finishing
      ? "Finishing current scan…"
      : busy
        ? "Scanning photo…"
        : starting
          ? "Waiting for camera permission…"
          : live
            ? liveStatus
            : !photoAllowed
              ? "Camera and photo scanning are not supported here. Find the card by name."
              : !cameraAllowed
                ? "Use a photo or find a card by name."
                : null;

  return (
    <>
      {live ? (
        <video
          ref={video}
          muted
          playsInline
          aria-label="Live camera preview"
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <div aria-hidden="true" className="absolute inset-0 bg-muted" />
      )}
      <div className="pointer-events-none relative grid min-h-0 flex-1 place-items-center">
        <svg
          aria-hidden="true"
          viewBox="0 0 126 176"
          className="h-[88%] max-w-[75%] text-primary drop-shadow-md"
        >
          <path
            d="M2 28V10a8 8 0 0 1 8-8h18m70 0h18a8 8 0 0 1 8 8v18m0 120v18a8 8 0 0 1-8 8H98m-70 0H10a8 8 0 0 1-8-8v-18"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <footer className="relative mx-auto grid max-h-[65dvh] max-w-full shrink-0 gap-1.5 overflow-y-auto overscroll-contain rounded-xl bg-background px-2 py-1.5 text-center">
        {notice}
        <p role="status" className="text-ui-meta text-muted-foreground empty:sr-only">
          {status}
        </p>
        {error && (
          <p role="alert" className="text-ui-meta text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-2">
          {cameraAllowed && (
            <Button
              variant={camera === "off" ? "primary" : "outline"}
              size="sm"
              disabled={camera === "off" && captureDisabled}
              onClick={camera === "off" ? onStart : onStop}
            >
              {camera === "off" ? <Camera aria-hidden="true" /> : <VideoOff aria-hidden="true" />}
              {live ? "Stop camera" : starting ? "Cancel camera" : "Start camera"}
            </Button>
          )}
          {live && (
            <Button
              variant="outline"
              size="sm"
              onClick={onRepeat}
              disabled={!onRepeat || captureDisabled || photoDisabled}
            >
              <Plus aria-hidden="true" /> Scan another copy
            </Button>
          )}
          {!live && busy && (
            <Button variant="outline" size="sm" onClick={onStop}>
              Cancel scan
            </Button>
          )}
          {photoAllowed && (
            <Button
              variant={cameraAllowed ? "outline" : "primary"}
              size="sm"
              className={cn(cameraAllowed && "max-sm:w-9 max-sm:px-0")}
              aria-label="Use photo"
              title="Use photo"
              disabled={captureDisabled || photoDisabled}
              onClick={() => photos.current?.click()}
            >
              <ImageUp aria-hidden="true" />
              <span className={cn(cameraAllowed && "hidden sm:inline")}>Use photo</span>
            </Button>
          )}
          <Button
            variant={photoAllowed ? "outline" : "primary"}
            size="sm"
            className="max-sm:w-9 max-sm:px-0"
            aria-label="Find card"
            title="Find card"
            disabled={captureDisabled}
            onClick={onLookup}
          >
            <Search aria-hidden="true" />
            <span className="hidden sm:inline">Find card</span>
          </Button>
          {settings}
          <input ref={photos} accept="image/*" type="file" hidden onChange={takeFile} />
        </div>
      </footer>
      {children}
    </>
  );
}
