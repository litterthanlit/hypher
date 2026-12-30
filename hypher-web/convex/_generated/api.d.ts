/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as actions from "../actions.js";
import type * as activity from "../activity.js";
import type * as agentEvents from "../agentEvents.js";
import type * as ai from "../ai.js";
import type * as apiKeyBcrypt from "../apiKeyBcrypt.js";
import type * as apiKeys from "../apiKeys.js";
import type * as authz from "../authz.js";
import type * as beta from "../beta.js";
import type * as betaInvites from "../betaInvites.js";
import type * as captureTokens from "../captureTokens.js";
import type * as cliDevice from "../cliDevice.js";
import type * as connections from "../connections.js";
import type * as council from "../council.js";
import type * as crons from "../crons.js";
import type * as github from "../github.js";
import type * as githubIntegrations from "../githubIntegrations.js";
import type * as githubInternal from "../githubInternal.js";
import type * as githubPat from "../githubPat.js";
import type * as githubProjectActions from "../githubProjectActions.js";
import type * as githubTokens from "../githubTokens.js";
import type * as handoffCheckpoints from "../handoffCheckpoints.js";
import type * as handoffVerdicts from "../handoffVerdicts.js";
import type * as handoffs from "../handoffs.js";
import type * as http from "../http.js";
import type * as httpRateLimit from "../httpRateLimit.js";
import type * as launchReadiness from "../launchReadiness.js";
import type * as ledger from "../ledger.js";
import type * as ledgerApi from "../ledgerApi.js";
import type * as ledgerHuman from "../ledgerHuman.js";
import type * as legacy from "../legacy.js";
import type * as lib_actionAuth from "../lib/actionAuth.js";
import type * as lib_apiKeyRehash from "../lib/apiKeyRehash.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_authenticatedAction from "../lib/authenticatedAction.js";
import type * as lib_captureChecks from "../lib/captureChecks.js";
import type * as lib_captureLedgerBridge from "../lib/captureLedgerBridge.js";
import type * as lib_clerk from "../lib/clerk.js";
import type * as lib_councilPractice from "../lib/councilPractice.js";
import type * as lib_generatedApiGap from "../lib/generatedApiGap.js";
import type * as lib_githubAgentEvents from "../lib/githubAgentEvents.js";
import type * as lib_githubBind from "../lib/githubBind.js";
import type * as lib_handoffRows from "../lib/handoffRows.js";
import type * as lib_ledgerBrief from "../lib/ledgerBrief.js";
import type * as lib_ledgerBriefRows from "../lib/ledgerBriefRows.js";
import type * as lib_ledgerEngine from "../lib/ledgerEngine.js";
import type * as lib_ledgerSchedule from "../lib/ledgerSchedule.js";
import type * as lib_ledgerValidators from "../lib/ledgerValidators.js";
import type * as lib_mcpContext from "../lib/mcpContext.js";
import type * as lib_projectMemoryWrite from "../lib/projectMemoryWrite.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_structuredHandoffValidators from "../lib/structuredHandoffValidators.js";
import type * as mcpApiKey from "../mcpApiKey.js";
import type * as oauth from "../oauth.js";
import type * as oauthContext from "../oauthContext.js";
import type * as objects from "../objects.js";
import type * as projectMemories from "../projectMemories.js";
import type * as projectMemoryActions from "../projectMemoryActions.js";
import type * as projectMemoryMcp from "../projectMemoryMcp.js";
import type * as projects from "../projects.js";
import type * as structuredHandoffs from "../structuredHandoffs.js";
import type * as subscriptions from "../subscriptions.js";
import type * as tags from "../tags.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  actions: typeof actions;
  activity: typeof activity;
  agentEvents: typeof agentEvents;
  ai: typeof ai;
  apiKeyBcrypt: typeof apiKeyBcrypt;
  apiKeys: typeof apiKeys;
  authz: typeof authz;
  beta: typeof beta;
  betaInvites: typeof betaInvites;
  captureTokens: typeof captureTokens;
  cliDevice: typeof cliDevice;
  connections: typeof connections;
  council: typeof council;
  crons: typeof crons;
  github: typeof github;
  githubIntegrations: typeof githubIntegrations;
  githubInternal: typeof githubInternal;
  githubPat: typeof githubPat;
  githubProjectActions: typeof githubProjectActions;
  githubTokens: typeof githubTokens;
  handoffCheckpoints: typeof handoffCheckpoints;
  handoffVerdicts: typeof handoffVerdicts;
  handoffs: typeof handoffs;
  http: typeof http;
  httpRateLimit: typeof httpRateLimit;
  launchReadiness: typeof launchReadiness;
  ledger: typeof ledger;
  ledgerApi: typeof ledgerApi;
  ledgerHuman: typeof ledgerHuman;
  legacy: typeof legacy;
  "lib/actionAuth": typeof lib_actionAuth;
  "lib/apiKeyRehash": typeof lib_apiKeyRehash;
  "lib/auth": typeof lib_auth;
  "lib/authenticatedAction": typeof lib_authenticatedAction;
  "lib/captureChecks": typeof lib_captureChecks;
  "lib/captureLedgerBridge": typeof lib_captureLedgerBridge;
  "lib/clerk": typeof lib_clerk;
  "lib/councilPractice": typeof lib_councilPractice;
  "lib/generatedApiGap": typeof lib_generatedApiGap;
  "lib/githubAgentEvents": typeof lib_githubAgentEvents;
  "lib/githubBind": typeof lib_githubBind;
  "lib/handoffRows": typeof lib_handoffRows;
  "lib/ledgerBrief": typeof lib_ledgerBrief;
  "lib/ledgerBriefRows": typeof lib_ledgerBriefRows;
  "lib/ledgerEngine": typeof lib_ledgerEngine;
  "lib/ledgerSchedule": typeof lib_ledgerSchedule;
  "lib/ledgerValidators": typeof lib_ledgerValidators;
  "lib/mcpContext": typeof lib_mcpContext;
  "lib/projectMemoryWrite": typeof lib_projectMemoryWrite;
  "lib/rateLimit": typeof lib_rateLimit;
  "lib/structuredHandoffValidators": typeof lib_structuredHandoffValidators;
  mcpApiKey: typeof mcpApiKey;
  oauth: typeof oauth;
  oauthContext: typeof oauthContext;
  objects: typeof objects;
  projectMemories: typeof projectMemories;
  projectMemoryActions: typeof projectMemoryActions;
  projectMemoryMcp: typeof projectMemoryMcp;
  projects: typeof projects;
  structuredHandoffs: typeof structuredHandoffs;
  subscriptions: typeof subscriptions;
  tags: typeof tags;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
