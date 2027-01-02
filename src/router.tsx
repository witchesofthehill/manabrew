import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, redirect } from "react-router-dom";
import { AppShell } from "@/components/layout/AppShell";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { isFeatureEnabled } from "@/featureFlags";
import { DESIGN_SYSTEM_ENABLED } from "@/config/designSystem";

const CardMockGallery = import.meta.env.DEV ? lazy(() => import("@/views/CardMockGallery")) : null;
const DesignSystem = DESIGN_SYSTEM_ENABLED ? lazy(() => import("@/views/DesignSystem")) : null;
import Lobby from "@/views/Lobby";
import DeckEditor from "@/views/DeckEditor";

import Game from "@/views/Game";
import Play from "@/views/Play";
import Replay from "@/views/Replay";
import Replays from "@/views/Replays";
import Draft from "@/views/Draft";
import MultiplayerDraft from "@/views/MultiplayerDraft";
import MultiplayerSealed from "@/views/MultiplayerSealed";
import Companion from "@/views/Companion";
import Sealed from "@/views/Sealed";
import Winston from "@/views/Winston";
import Gauntlet from "@/views/Gauntlet";
import Settings from "@/views/Settings";
import About from "@/views/About";
import Search from "@/views/Search";
import DeckHub from "@/views/DeckHub";
import AuthCallback from "@/views/AuthCallback";
import MyCollection from "@/views/MyCollection";
import SharedDeck from "@/views/SharedDeck";

export const router = createBrowserRouter([
  {
    path: "/",
    element: <AppShell />,
    errorElement: (
      <div className="flex items-center justify-center h-[100dvh] text-destructive">
        <div className="text-center">
          <h1 className="text-2xl font-bold">Page Not Found</h1>
          <p className="mt-2 text-muted-foreground">The page you're looking for doesn't exist.</p>
          <a href="/" className="mt-4 inline-block text-primary hover:underline">
            Go Home
          </a>
        </div>
      </div>
    ),
    children: [
      {
        index: true,
        loader: ({ request }) => {
          const url = new URL(request.url);
          return redirect(`${url.searchParams.has("d") ? "/play/shared" : "/play"}${url.search}`);
        },
        element: <Navigate to="/play" replace />,
      },
      {
        path: "play/shared",
        element: <SharedDeck />,
      },
      {
        path: "play/*",
        element: (
          <ErrorBoundary context="Play">
            <Play />
          </ErrorBoundary>
        ),
      },
      {
        path: "replays",
        element: (
          <ErrorBoundary context="Replays">
            <Replays />
          </ErrorBoundary>
        ),
      },
      {
        path: "replays/:replayId",
        element: (
          <ErrorBoundary context="Replay">
            <Replay />
          </ErrorBoundary>
        ),
      },
      {
        path: "lobby",
        element: (
          <ErrorBoundary context="Lobby">
            <Lobby />
          </ErrorBoundary>
        ),
      },
      {
        path: "search",
        element: (
          <ErrorBoundary context="Search">
            <Search />
          </ErrorBoundary>
        ),
      },
      {
        path: "deck-editor",
        element: (
          <ErrorBoundary context="Deck Editor">
            <DeckEditor />
          </ErrorBoundary>
        ),
      },
      ...(isFeatureEnabled("accounts")
        ? [
            {
              path: "mycollection",
              element: (
                <ErrorBoundary context="My Collection">
                  <MyCollection />
                </ErrorBoundary>
              ),
            },
          ]
        : []),
      ...(isFeatureEnabled("deckHub")
        ? [
            {
              path: "hub/*",
              element: (
                <ErrorBoundary context="Community">
                  <DeckHub />
                </ErrorBoundary>
              ),
            },
          ]
        : []),
      {
        path: "game/:gameId",
        element: (
          <ErrorBoundary context="Game">
            <Game />
          </ErrorBoundary>
        ),
      },
      {
        path: "draft/multiplayer",
        element: (
          <ErrorBoundary context="MultiplayerDraft">
            <MultiplayerDraft />
          </ErrorBoundary>
        ),
      },
      {
        path: "sealed/multiplayer",
        element: (
          <ErrorBoundary context="MultiplayerSealed">
            <MultiplayerSealed />
          </ErrorBoundary>
        ),
      },
      {
        path: "draft/:draftId",
        element: (
          <ErrorBoundary context="Draft">
            <Draft />
          </ErrorBoundary>
        ),
      },
      {
        path: "limited",
        element: <Navigate to="/play/offline/limited" replace />,
      },
      {
        path: "companion",
        element: (
          <ErrorBoundary context="Companion">
            <Companion />
          </ErrorBoundary>
        ),
      },
      {
        path: "sealed/:id",
        element: (
          <ErrorBoundary context="Sealed">
            <Sealed />
          </ErrorBoundary>
        ),
      },
      {
        path: "winston/:winstonId",
        element: (
          <ErrorBoundary context="Winston">
            <Winston />
          </ErrorBoundary>
        ),
      },
      {
        path: "gauntlet/:gauntletId",
        element: (
          <ErrorBoundary context="Gauntlet">
            <Gauntlet />
          </ErrorBoundary>
        ),
      },
      ...(isFeatureEnabled("accounts")
        ? [
            {
              path: "auth/callback",
              element: (
                <ErrorBoundary context="Auth">
                  <AuthCallback />
                </ErrorBoundary>
              ),
            },
          ]
        : []),
      {
        path: "settings",
        element: (
          <ErrorBoundary context="Settings">
            <Settings />
          </ErrorBoundary>
        ),
      },
      {
        path: "about",
        element: (
          <ErrorBoundary context="About">
            <About />
          </ErrorBoundary>
        ),
      },
      ...(CardMockGallery
        ? [
            {
              path: "card-mock",
              element: (
                <ErrorBoundary context="Card Mock">
                  <Suspense fallback={null}>
                    <CardMockGallery />
                  </Suspense>
                </ErrorBoundary>
              ),
            },
          ]
        : []),
      ...(DesignSystem
        ? [
            {
              path: "design-system",
              element: (
                <ErrorBoundary context="Design System">
                  <Suspense fallback={null}>
                    <DesignSystem />
                  </Suspense>
                </ErrorBoundary>
              ),
            },
          ]
        : []),
    ],
  },
]);
