import { Camera, ImageUp, ScanLine, Search } from "lucide-react";
import { useRef, type ChangeEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ScannerCameraProps {
  video: RefObject<HTMLVideoElement | null>;
  camera: "off" | "starting" | "live";
  cameraAllowed: boolean;
  continuous: boolean;
  captureDisabled: boolean;
  progress: { loaded: number; total: number } | null;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  onLookup: () => void;
  onStop: () => void;
  onCapture: (file?: File) => void;
}

export function CollectionScannerCamera({
  video,
  camera,
  cameraAllowed,
  continuous,
  captureDisabled,
  progress,
  busy,
  error,
  onStart,
  onLookup,
  onStop,
  onCapture,
}: ScannerCameraProps) {
  const photos = useRef<HTMLInputElement>(null);
  const live = camera === "live";

  function takeFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) onCapture(file);
  }

  return (
    <section aria-label="Camera and photo capture" className="grid min-w-0 content-start gap-3">
      <div className="relative grid aspect-[4/3] max-h-[50dvh] min-h-56 place-items-center overflow-hidden rounded-xl border bg-muted md:aspect-[16/10]">
        <video
          ref={video}
          muted
          playsInline
          aria-label="Live camera preview"
          aria-hidden={!live}
          className={cn("absolute inset-0 size-full object-contain", !live && "invisible")}
        />
        {live ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 126 176"
            className="pointer-events-none absolute top-1/2 left-1/2 h-[78%] max-w-[65%] -translate-x-1/2 -translate-y-1/2 text-primary"
          >
            <path
              d="M2 28V10a8 8 0 0 1 8-8h18m70 0h18a8 8 0 0 1 8 8v18m0 120v18a8 8 0 0 1-8 8H98m-70 0H10a8 8 0 0 1-8-8v-18"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : (
          <div className="grid justify-items-center gap-3 p-4 text-center">
            <div className="grid aspect-[63/88] w-14 place-items-center rounded-lg border border-dashed border-muted-foreground/60 text-muted-foreground sm:w-16">
              <ScanLine className="size-6" aria-hidden="true" />
            </div>
            {camera === "starting" ? (
              <p role="status" className="text-ui-body text-muted-foreground">
                Waiting for camera permission…
              </p>
            ) : (
              <>
                <p className="text-ui-body text-muted-foreground">
                  {cameraAllowed
                    ? "Place one card at a time in the frame."
                    : "Use a photo or find a card by name."}
                </p>
                {cameraAllowed && (
                  <Button variant="primary" onClick={onStart} disabled={captureDisabled}>
                    <Camera aria-hidden="true" /> Start camera
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {live && continuous && (
        <p className="text-ui-meta text-muted-foreground">Clear the frame between cards.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {live && !continuous && (
          <Button variant="primary" onClick={() => onCapture()} disabled={captureDisabled}>
            <ScanLine aria-hidden="true" /> Scan card
          </Button>
        )}
        <Button
          variant={cameraAllowed ? "outline" : "primary"}
          disabled={captureDisabled}
          onClick={() => photos.current?.click()}
        >
          <ImageUp aria-hidden="true" /> Use photo
        </Button>
        <Button variant="outline" disabled={captureDisabled} onClick={onLookup}>
          <Search aria-hidden="true" /> Find card
        </Button>
        {camera !== "off" && (
          <Button variant="ghost" onClick={onStop}>
            {camera === "starting" ? "Cancel camera" : "Stop camera"}
          </Button>
        )}
        <input ref={photos} accept="image/*" type="file" hidden onChange={takeFile} />
      </div>
      {progress && (
        <div className="flex flex-wrap items-center gap-2" role="status">
          <p className="text-ui-meta text-muted-foreground">
            {progress.total > 0
              ? `Loading scanner data… ${Math.round((100 * progress.loaded) / progress.total)}%`
              : "Preparing scanner data…"}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={onStop}>
            Cancel download
          </Button>
        </div>
      )}
      {busy && !progress && (
        <p role="status" className="text-ui-meta text-muted-foreground">
          Checking printing…
        </p>
      )}
      {error && (
        <p role="alert" className="text-ui-meta text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
