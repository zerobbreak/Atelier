import { BOARD_LIMITS, MAX_BOARD_LINKS, MAX_FLOW_EDGES, MAX_NODE_DEPTH } from "@atelier/schema";

// The edit engine writes its refusals for an agent ("Operation 0 (update): node "x" isn't in board ..."). A person
// must never see those words, an id or a path, so each cause a person can bring about maps to one fixed sentence
// and everything else gets the general one. Matching is on the engine's wording; edit-messages.test.ts feeds it
// real engine errors, so a rewording in @atelier/schema fails a test here instead of showing the general sentence.

export const GENERAL_REFUSAL = "That change couldn't be made. Check it and try again.";
export const BOARD_NAME_SENTENCE = `Give the board a name of 1 to ${BOARD_LIMITS.nameLength} characters.`;

const RULES: Array<[RegExp, string]> = [
  [/boards share the id|nodes in this board share the id|arrows in this board share the id/, "Two boards or parts share the same id, so Atelier can't tell which one is meant."],
  [/^Board ".*" doesn't exist in this project|^(?:add|remove) link: board .* doesn't exist/, "That board doesn't exist in this project any more."],
  [/isn't in board/, "That part isn't on this board any more. It may have been changed somewhere else."],
  [/nest nodes more than|nested more than/, `That would nest parts more than ${MAX_NODE_DEPTH} levels deep.`],
  [/this would make \d+ nodes in the board/, `A board can hold ${BOARD_LIMITS.nodesPerBoard} parts. Use a new board for the rest.`],
  [/the project already has \d+ boards/, `A project can hold ${BOARD_LIMITS.boards} boards.`],
  [/board name must be|board name can't be blank|\(rename_board\): invalid/, BOARD_NAME_SENTENCE],
  [/must be a type token/, "Choose one of the project's text styles for the font."],
  [/uses a token whose value in the project brain is unsafe/, "That token's value in the project isn't safe to use, so it can't be applied."],
  [/has an unsafe value/, "That style value isn't allowed. Use plain colours and sizes, or the project's tokens."],
  [/name is \d+ characters|text is \d+ characters/, "That name or text is too long."],
  [/there is already an arrow from/, "Those two steps are already joined by an arrow."],
  [/can't start and end at the same step|are in different flows|isn't a step/, "An arrow has to join two different steps of the same flow."],
  [/this board already has \d+ arrows/, `A flow can hold ${MAX_FLOW_EDGES} arrows.`],
  [/Arrows and screens only exist on boards of kind/, "Arrows and screens only work on flow boards."],
  [/A step can only show a screen|isn't an artboard of board|so a step can't show one of its screens/, "A step can only show a screen from a Screens board."],
  [/is the root of the board/, "The top level of a board can't be moved or removed."],
  [/can't be moved into itself/, "A part can't be moved inside itself."],
  [/^add link: a board can't link to itself/, "A board can't link to itself."],
  [/^add link: the project already has \d+ links/, `A project can hold ${MAX_BOARD_LINKS} links.`],
  [/^add link: .* already /, "Those boards are already linked that way."],
  [/^remove link: there is no link/, "That link isn't there any more."],
];

/** The plain sentence for a BoardOpError message. Never contains the original text. */
export function explainBoardOpError(message: string): string {
  for (const [pattern, sentence] of RULES) if (pattern.test(message)) return sentence;
  return GENERAL_REFUSAL;
}
