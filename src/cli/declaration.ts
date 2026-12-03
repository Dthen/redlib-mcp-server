import type { ZodType } from "zod";
import {
  getFrontPageSchema,
  getPostSchema,
  getPostsSchema,
  getSubredditInfoSchema,
  getUserSchema,
  getWikiPageSchema,
  searchCommentsSchema,
  searchPostsSchema,
  searchSubredditsSchema,
  searchUsersSchema,
} from "../schemas.js";
import type { OperationName } from "../operations/index.js";
import { frontPageBinding } from "./commands/front-page.js";
import { postBinding } from "./commands/post.js";
import { postsBinding } from "./commands/posts.js";
import { searchCommentsBinding } from "./commands/search-comments.js";
import { searchPostsBinding } from "./commands/search-posts.js";
import { searchSubredditsBinding } from "./commands/search-subreddits.js";
import { searchUsersBinding } from "./commands/search-users.js";
import { subredditInfoBinding } from "./commands/subreddit-info.js";
import { userBinding } from "./commands/user.js";
import { wikiBinding } from "./commands/wiki.js";

/**
 * The one declaration table: command names, operands, flags, schema and
 * operation bindings. Help, argv scanning, validation and dispatch all read
 * this registry; there is no second metadata table.
 */

export interface OperandSpec {
  /** Schema property this positional fills. */
  property: string;
  /** Uppercase operand label used by usage/help. */
  name: string;
  description: string;
  required: boolean;
}

export interface ValueFlagSpec {
  kind: "value";
  /** Long option name without the leading `--`. */
  name: string;
  /** Schema property this option fills. */
  property: string;
  converter: "string" | "limit";
}

export interface BooleanPairFlagSpec {
  kind: "boolean-pair";
  property: string;
  positive: string;
  negative: string;
}

export type FlagSpec = ValueFlagSpec | BooleanPairFlagSpec;

export interface CommandDeclaration {
  id: string;
  summary: string;
  description: string;
  operands: readonly OperandSpec[];
  flags: readonly FlagSpec[];
  schema: ZodType<any>;
}

export interface ExecutableOperationBinding {
  operation: OperationName;
  render: (result: unknown) => string;
  execute?: never;
}

export interface ExecutableFunctionBinding {
  /** Test-only injected execution; production bindings name an operation. */
  execute: (input: unknown, ctx: import("../operations/types.js").OperationContext) => Promise<unknown>;
  render: (result: unknown) => string;
  operation?: never;
}

export type ExecutableBinding = ExecutableOperationBinding | ExecutableFunctionBinding;

export type CommandSpec = CommandDeclaration & { binding: ExecutableBinding };

export interface CliRegistry {
  declarations: readonly CommandDeclaration[];
  valueFlagNames: ReadonlySet<string>;
  specs: readonly CommandSpec[];
  byName: ReadonlyMap<string, CommandSpec>;
}

const valueFlag = (
  name: string,
  property: string,
  converter: "string" | "limit" = "string"
): ValueFlagSpec => ({ kind: "value", name, property, converter });

const queryOperand: OperandSpec = {
  property: "query",
  name: "QUERY",
  description: "Search query",
  required: true,
};

const subredditOperand: OperandSpec = {
  property: "subreddit",
  name: "SUBREDDIT",
  description: "Subreddit name (without r/)",
  required: true,
};

const limitFlag = () => valueFlag("limit", "limit", "limit");
const subredditFlag = () => valueFlag("subreddit", "subreddit");

/** All ten contract commands. Rows exist before their executable binding. */
export const productDeclarations: readonly CommandDeclaration[] = [
  {
    id: "search-posts",
    summary: "Search Reddit posts",
    description: "Search Reddit posts through the configured Redlib instance.",
    operands: [queryOperand],
    flags: [
      subredditFlag(),
      valueFlag("sort", "sort"),
      valueFlag("time-filter", "t"),
      limitFlag(),
      valueFlag("flair", "flair"),
      valueFlag("author", "author"),
      valueFlag("selftext", "selftext"),
      {
        kind: "boolean-pair",
        property: "self_post_only",
        positive: "self-post-only",
        negative: "no-self-post-only",
      },
    ],
    schema: searchPostsSchema,
  },
  {
    id: "posts",
    summary: "List posts from a subreddit",
    description: "Get posts from a specific subreddit with a sort and time filter.",
    operands: [subredditOperand],
    flags: [
      valueFlag("sort", "sort"),
      valueFlag("time-filter", "t"),
      limitFlag(),
    ],
    schema: getPostsSchema,
  },
  {
    id: "post",
    summary: "Get one post and its comments",
    description: "Get a specific Reddit post and its comments.",
    operands: [
      {
        property: "postId",
        name: "POST_REF",
        description: "Post ID, permalink URL, or share reference",
        required: true,
      },
    ],
    flags: [
      subredditFlag(),
      valueFlag("comment-sort", "comment_sort"),
      valueFlag("comment-limit", "comment_limit", "limit"),
    ],
    schema: getPostSchema,
  },
  {
    id: "search-subreddits",
    summary: "Search subreddits",
    description: "Search for subreddits and return their names and descriptions.",
    operands: [queryOperand],
    flags: [limitFlag()],
    schema: searchSubredditsSchema,
  },
  {
    id: "search-users",
    summary: "Search users",
    description: "Search for Reddit users.",
    operands: [queryOperand],
    flags: [limitFlag()],
    schema: searchUsersSchema,
  },
  {
    id: "subreddit-info",
    summary: "Get subreddit information",
    description: "Get subreddit description, rules and metadata.",
    operands: [subredditOperand],
    flags: [],
    schema: getSubredditInfoSchema,
  },
  {
    id: "user",
    summary: "Get a user profile",
    description: "Get a Reddit user's profile, posts and comments.",
    operands: [
      {
        property: "username",
        name: "USERNAME",
        description: "Reddit username (without u/)",
        required: true,
      },
    ],
    flags: [
      valueFlag("listing", "listing"),
      valueFlag("sort", "sort"),
      valueFlag("time-filter", "t"),
      limitFlag(),
    ],
    schema: getUserSchema,
  },
  {
    id: "front-page",
    summary: "Get the front page",
    description: "Get posts from the popular feed or r/all.",
    operands: [],
    flags: [
      valueFlag("feed", "feed"),
      valueFlag("sort", "sort"),
      valueFlag("time-filter", "t"),
      limitFlag(),
    ],
    schema: getFrontPageSchema,
  },
  {
    id: "search-comments",
    summary: "Search Reddit comments",
    description: "Search Reddit comments through the configured Redlib instance.",
    operands: [queryOperand],
    flags: [
      subredditFlag(),
      valueFlag("sort", "sort"),
      valueFlag("time-filter", "t"),
      limitFlag(),
    ],
    schema: searchCommentsSchema,
  },
  {
    id: "wiki",
    summary: "Get a subreddit wiki page",
    description: "Get the contents of a subreddit wiki page.",
    operands: [
      subredditOperand,
      {
        property: "page",
        name: "PAGE",
        description: "Wiki page name (default: index)",
        required: false,
      },
    ],
    flags: [],
    schema: getWikiPageSchema,
  },
];

/** Only operations implemented in this slice carry a binding. */
export const productBindings: Readonly<Record<string, ExecutableBinding>> = {
  "search-posts": searchPostsBinding,
  posts: postsBinding,
  post: postBinding,
  "search-subreddits": searchSubredditsBinding,
  "search-users": searchUsersBinding,
  "subreddit-info": subredditInfoBinding,
  user: userBinding,
  "front-page": frontPageBinding,
  "search-comments": searchCommentsBinding,
  wiki: wikiBinding,
};

/**
 * Build one registry for one invocation. Pure: fresh sets/maps/spec objects,
 * no environment read, no I/O and no module-state mutation.
 */
export function buildRegistry(
  declarations: readonly CommandDeclaration[] = productDeclarations,
  executableBindings: Readonly<Record<string, ExecutableBinding>> = productBindings
): CliRegistry {
  const declared = new Map<string, CommandDeclaration>();
  for (const declaration of declarations) {
    if (declared.has(declaration.id)) {
      throw new Error(`Duplicate command declaration: ${declaration.id}`);
    }
    declared.set(declaration.id, declaration);
  }
  for (const id of Object.keys(executableBindings)) {
    if (!declared.has(id)) {
      throw new Error(`Command binding names an unknown declaration: ${id}`);
    }
  }

  const valueFlagNames = new Set<string>();
  for (const declaration of declarations) {
    for (const flag of declaration.flags) {
      if (flag.kind === "value") valueFlagNames.add(flag.name);
    }
  }

  const specs: CommandSpec[] = [];
  const byName = new Map<string, CommandSpec>();
  for (const declaration of declarations) {
    const binding = executableBindings[declaration.id];
    if (!binding) continue;
    const spec: CommandSpec = { ...declaration, binding };
    specs.push(spec);
    byName.set(spec.id, spec);
  }

  return { declarations, valueFlagNames, specs, byName };
}

/** Find an operational flag declaration anywhere in the table. */
export function findDeclaredFlag(
  declarations: readonly CommandDeclaration[],
  name: string
): FlagSpec | undefined {
  for (const declaration of declarations) {
    for (const flag of declaration.flags) {
      if (flag.kind === "value") {
        if (flag.name === name) return flag;
      } else if (flag.positive === name || flag.negative === name) {
        return flag;
      }
    }
  }
  return undefined;
}

/** Whether a selected command declares this operational option name. */
export function specAcceptsFlag(spec: CommandSpec, name: string): boolean {
  return spec.flags.some((flag) =>
    flag.kind === "value" ? flag.name === name : flag.positive === name || flag.negative === name
  );
}
