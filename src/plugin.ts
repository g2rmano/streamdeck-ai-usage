import streamDeck from "@elgato/streamdeck";

import { AgyAction, ClaudeAction, CodexAction } from "./actions/usage-action.ts";

streamDeck.actions.registerAction(new ClaudeAction());
streamDeck.actions.registerAction(new CodexAction());
streamDeck.actions.registerAction(new AgyAction());

void streamDeck.connect();
