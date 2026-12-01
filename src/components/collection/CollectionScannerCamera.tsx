import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Camera, ImageUp, ScanLine, Search, X } from "lucide-react";
import { useRef, type ChangeEvent, type ReactNode, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface ScannerCameraProps {
  video: Ref<HTMLVideoElement>;
  camera: "off" | "starting" | "live";
  cameraAllowed: boolean;
  continuous: boolean;
  captureDisabled: boolean;
  progress: { loaded: number; total: number } | null;
  busy: boolean;
  error: string | null;
  actions: ReactNode;
  settings: ReactNode;
  children: ReactNode;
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
  actions,
  settings,
  children,
  onStart,
  onLookup,
  onStop,
  onCapture,
}: ScannerCameraProps) {
  const photos = useRef<HTMLInputElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const live = camera === "live";

  function takeFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) onCapture(file);
  }

  const tools = (
    <>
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
      <input ref={photos} accept="image/*" type="file" hidden onChange={takeFile} />
    </>
  );
  const status = progress ? (
    <p role="status">
      {progress.total > 0
        ? `Loading scanner data… ${Math.round((100 * progress.loaded) / progress.total)}%`
        : "Preparing scanner data…"}
    </p>
  ) : busy ? (
    <p role="status">Checking printing…</p>
  ) : live && continuous ? (
    <p>Clear the frame between cards.</p>
  ) : null;

  return (
    <Dialog open={live} onOpenChange={(open) => !open && onStop()}>
      <section
        aria-label="Camera and photo capture"
        className={cn("min-w-0", live ? "hidden" : "grid gap-3")}
      >
        {!live && <div className="flex flex-wrap gap-2">{actions}</div>}
        <div className="grid min-h-56 place-items-center rounded-xl border bg-muted p-4 text-center">
          <div className="grid justify-items-center gap-3">
            <div className="grid aspect-[63/88] w-14 place-items-center rounded-lg border border-dashed border-muted-foreground/60 text-muted-foreground sm:w-16">
              <ScanLine className="size-6" aria-hidden="true" />
            </div>
            {camera === "starting" ? (
              <>
                <p role="status">Waiting for camera permission…</p>
                <Button variant="outline" onClick={onStop}>
                  Cancel camera
                </Button>
              </>
            ) : (
              <>
                <p className="text-ui-body text-muted-foreground">
                  {cameraAllowed
                    ? "Place one card at a time in the frame."
                    : "Use a photo or find a card by name."}
                </p>
                {cameraAllowed && (
                  <Button
                    ref={start}
                    variant="primary"
                    onClick={onStart}
                    disabled={captureDisabled}
                  >
                    <Camera aria-hidden="true" /> Start camera
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        {!live && (
          <>
            <div className="flex flex-wrap gap-2">{tools}</div>
            {settings}
            {status && <div className="text-ui-meta text-muted-foreground">{status}</div>}
            {busy && (
              <Button variant="ghost" size="sm" className="justify-self-start" onClick={onStop}>
                Cancel scan
              </Button>
            )}
            {error && (
              <p role="alert" className="text-ui-meta text-destructive">
                {error}
              </p>
            )}
            {children}
          </>
        )}
      </section>
      <DialogPortal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 top-0 z-50 grid h-[100dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-background p-3 pt-[calc(var(--safe-area-inset-top)+0.75rem)] pr-[calc(var(--safe-area-inset-right)+0.75rem)] pb-[calc(var(--safe-area-inset-bottom)+0.75rem)] pl-[calc(var(--safe-area-inset-left)+0.75rem)]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            stop.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            start.current?.focus();
          }}
        >
          <DialogTitle className="sr-only">Scan cards</DialogTitle>
          <video
            ref={video}
            muted
            playsInline
            aria-label="Live camera preview"
            className="absolute inset-0 size-full object-cover"
          />
          <header className="relative flex flex-wrap items-start justify-between gap-2 pb-2">
            <Button
              ref={stop}
              variant="outline"
              size="icon"
              aria-label="Stop camera"
              onClick={onStop}
            >
              <X aria-hidden="true" />
            </Button>
            <div className="flex flex-wrap justify-end gap-2">{actions}</div>
          </header>
          <div className="pointer-events-none relative grid min-h-0 place-items-center">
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
          <footer className="relative grid min-w-0 gap-2 justify-self-center rounded-xl bg-background px-3 py-2 text-center">
            {status && <div className="text-ui-meta text-muted-foreground">{status}</div>}
            {error && (
              <p role="alert" className="text-ui-meta text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {!continuous && (
                <Button variant="primary" onClick={() => onCapture()} disabled={captureDisabled}>
                  <ScanLine aria-hidden="true" /> Scan card
                </Button>
              )}
              {tools}
              {settings}
            </div>
          </footer>
          {children}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
