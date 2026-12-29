"""Loading Template YAML while remembering where every node was, and reading it back.

An error the Operator cannot find is not much better than no error, so this module is the
one place `yaml` is imported (AD-2 permits the parser; nothing else in `application/` needs
it) and every mapping and sequence it produces carries the 1-based line it began on.

`LinedMap` additionally carries `key_lines`, the line of each key's own scalar node. That
is what makes the reporting rule possible:

- an offence about a key or its scalar value is reported at `key_lines[key]`;
- an offence about a nested mapping or sequence is reported at that child's `line`.

Without `key_lines`, `version: "1"` on line 2 would be reported at the line the enclosing
document opened on, which is not where the Operator has to look.

`key_lines` records keys by their raw scalar text. Every key of DSL v1 is a string, so the
raw text and the constructed key are the same; a key that is not hashable is refused by the
loader, and a hashable non-string key (`5`, `~`, a date) is kept for the checkers to report.

`key_order` lists every constructed key with its own line, duplicates and non-string keys
included, because the built dict keeps one of two equal keys and `key_lines` is keyed by raw
text: a checker that must report a repeated or non-string key at its own line reads it there.

The readers below (`as_map`, `as_seq`, `child_steps`, `iter_steps`, `iter_scoped_steps`) all
answer "nothing" rather than raising when the tree is not the shape asked for. That is what
lets a checker skip a subtree it cannot read and still report every problem it can name
in the same pass.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Hashable, Iterator
from dataclasses import dataclass
from typing import Any

import yaml

#: Where a problem with no position of its own is reported.
FIRST_LINE = 1

#: The three key names the readers here need. The rest of the table lives in `keys.py`.
STEPS_KEY = "steps"
FOR_EACH_KEY = "for_each"
AS_KEY = "as"

BIND_KEY = "bind"

BOOL_TAG = "tag:yaml.org,2002:bool"

#: What a variable name may be in an expression; `bind` keys follow the same grammar.
NAME_PATTERN = r"[a-z_][a-z0-9_]*"
_NAME = re.compile(NAME_PATTERN)

#: What a loop-scoped name stands for: a list entry, or the text a `bind` produced.
ITEM_TYPE = "item"
TEXT_TYPE = "text"

#: Visible loop names mapped to their type (`ITEM_TYPE` or `TEXT_TYPE`).
Scope = dict[str, str]


class LinedMap(dict[Any, Any]):
    """A YAML mapping that remembers its own line and the line of each of its keys."""

    def __init__(self, source: Any = ()) -> None:
        super().__init__(source)
        #: 1-based line the mapping began on.
        self.line: int = FIRST_LINE
        #: 1-based line of each key's own scalar node.
        self.key_lines: dict[str, int] = {}
        #: Every constructed key in document order with its key node's line, duplicates kept.
        self.key_order: list[tuple[Any, int]] = []


class LinedSeq(list[Any]):
    """A YAML sequence that remembers its own line."""

    def __init__(self, source: Any = ()) -> None:
        super().__init__(source)
        #: 1-based line the sequence began on.
        self.line: int = FIRST_LINE


class LineLoader(yaml.SafeLoader):
    """`yaml.SafeLoader`, except that every mapping and sequence records its position.

    Both overrides construct deeply. The base loader builds collections lazily so that
    recursive aliases can be resolved, and a half-built child would reach the constructor
    below with no position on it; DSL v1 has no recursive alias to lose by it.
    """

    def construct_mapping(self, node: yaml.MappingNode, deep: bool = False) -> LinedMap:
        # YAML 1.1 resolves an untagged plain `on`, `yes` or `no` to a bool, and AD-22 names a
        # DSL key `on`: such a key is taken as the text it was written as. The node is left
        # alone, so an alias of it used as a value, and an explicit `!!bool` key, keep YAML's
        # own reading; pairs are built one by one because two such keys would collide as bools.
        self.flatten_mapping(node)
        built: dict[Any, Any] = {}
        key_order: list[tuple[Any, int]] = []
        for key_node, value_node in node.value:
            key = key_node.value if _bool_text(key_node) else self._deep(key_node)
            if not isinstance(key, Hashable):
                raise yaml.constructor.ConstructorError(
                    "while constructing a mapping",
                    node.start_mark,
                    "found unhashable key",
                    key_node.start_mark,
                )
            built[key] = self._deep(value_node)
            key_order.append((key, key_node.start_mark.line + 1))
        mapping = LinedMap(built)
        mapping.key_order = key_order
        mapping.line = node.start_mark.line + 1
        mapping.key_lines = {key.value: key.start_mark.line + 1 for key, _ in node.value}
        return mapping

    def _deep(self, node: yaml.Node) -> Any:
        construct: Callable[..., Any] = self.construct_object
        return construct(node, deep=True)

    def construct_sequence(self, node: yaml.SequenceNode, deep: bool = False) -> LinedSeq:
        sequence = LinedSeq(super().construct_sequence(node, deep=True))
        sequence.line = node.start_mark.line + 1
        return sequence


def _bool_text(key: yaml.Node) -> bool:
    """Whether `key` is a plain scalar YAML resolved to a bool with no tag written on it.

    The node does not record whether its tag was explicit, so the source is read: anything
    written before the value (an anchor, a tag) is in the slice ahead of it.
    """
    if not isinstance(key, yaml.ScalarNode) or key.tag != BOOL_TAG or key.style is not None:
        return False
    start, end = key.start_mark, key.end_mark
    written = (start.buffer or "")[start.pointer : end.pointer]
    return "!" not in written[: len(written) - len(key.value)]


def _lined_map(loader: LineLoader, node: yaml.MappingNode) -> LinedMap:
    return loader.construct_mapping(node, deep=True)


def _lined_seq(loader: LineLoader, node: yaml.SequenceNode) -> LinedSeq:
    return loader.construct_sequence(node, deep=True)


# The default map and sequence constructors are generators that yield an empty container
# first and fill it afterwards, which would discard the subclass the overrides return.
LineLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _lined_map)
LineLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_SEQUENCE_TAG, _lined_seq)


@dataclass(frozen=True)
class LoadedYaml:
    """The document, or the line an `invalid yaml` error belongs on when there is none."""

    root: LinedMap | None
    line: int
    #: `False` only when the text did not load as YAML at all; a loaded non-mapping is `True`.
    loaded: bool = True


def _error_line(error: yaml.YAMLError) -> int:
    """The line the loader stopped at, or the first line when it names no position.

    A `ReaderError` — an unacceptable character in the text — carries no mark at all, so
    the fallback is reached by real input and not only in theory.
    """
    mark = getattr(error, "problem_mark", None)
    if mark is None:
        return FIRST_LINE
    return int(mark.line) + 1


def load_with_lines(text: str) -> LoadedYaml:
    """Load one YAML document, or report the line it could not be loaded at.

    Never raises: a text that does not parse (including one whose scalars the loader cannot
    construct, or that nests past the recursion limit), an empty text, and a root that is not a
    mapping are all "no document", which the caller reports as `invalid yaml`.
    """
    try:
        # `LineLoader` subclasses `SafeLoader`: no arbitrary object is ever constructed.
        document = yaml.load(text, Loader=LineLoader)
    except yaml.YAMLError as error:
        return LoadedYaml(None, _error_line(error), loaded=False)
    except Exception:
        return LoadedYaml(None, FIRST_LINE, loaded=False)
    if isinstance(document, LinedMap):
        return LoadedYaml(document, document.line)
    return LoadedYaml(None, FIRST_LINE)


# --- reading the tree back ---------------------------------------------------------------


def as_map(value: object) -> LinedMap | None:
    """`value` when it is a mapping, else `None`."""
    return value if isinstance(value, LinedMap) else None


def as_seq(value: object) -> LinedSeq | None:
    """`value` when it is a sequence, else `None`."""
    return value if isinstance(value, LinedSeq) else None


def load_sequence(text: str) -> LinedSeq | None:
    """Load one YAML document whose root is a sequence, or `None` for anything else.

    A `stories.yaml` is data the Operator's repository holds, not a Template — but it is
    still YAML, and `yaml` is imported here and nowhere else (AD-2). Like `load_with_lines`
    this never raises: text that does not parse, an empty text and a root that is not a
    sequence are all "no list", which the planner reports as `list file is not a list`.
    """
    try:
        # `LineLoader` subclasses `SafeLoader`: no arbitrary object is ever constructed.
        document = yaml.load(text, Loader=LineLoader)
    except Exception:
        return None
    return as_seq(document)


def line_of(node: object, default: int) -> int:
    """The line a mapping or sequence began on, or `default` for anything else."""
    return int(getattr(node, "line", default))


def key_line(mapping: LinedMap, key: str, default: int) -> int:
    """The line `key` was written on, or `default` when the mapping does not hold it."""
    return mapping.key_lines.get(key, default)


def is_for_each(node: LinedMap) -> bool:
    """True when this entry of a `steps:` list is the loop construct, not a step."""
    return FOR_EACH_KEY in node


def child_steps(node: LinedMap) -> list[LinedMap]:
    """The step mappings under this node's `steps:`, skipping every entry that is not one."""
    found: list[LinedMap] = []
    entries = as_seq(node.get(STEPS_KEY))
    if entries is None:
        return found
    for entry in entries:
        child = as_map(entry)
        if child is not None:
            found.append(child)
    return found


def iter_steps(root: LinedMap) -> Iterator[tuple[LinedMap, str | None]]:
    """Every step mapping in the file, paired with the item name in scope where it has one.

    A `for_each` construct is yielded like any other entry — the caller decides what its
    keys mean — and its own `steps` follow it, at any depth, carrying the innermost `as`.
    """
    yield from _iter_steps(root, None)


def _iter_steps(parent: LinedMap, item: str | None) -> Iterator[tuple[LinedMap, str | None]]:
    for node in child_steps(parent):
        yield node, item
        if is_for_each(node):
            declared = node.get(AS_KEY)
            yield from _iter_steps(node, declared if isinstance(declared, str) else None)


def bind_names(node: LinedMap) -> list[str]:
    """The names a loop's `bind` declares: its string keys that are variable names.

    A `bind` that is not a map, and a key that is not a name, declare nothing; the key
    table reports them.
    """
    bound = as_map(node.get(BIND_KEY))
    if bound is None:
        return []
    return [key for key in bound if isinstance(key, str) and _NAME.fullmatch(key)]


def iter_scoped_steps(root: LinedMap) -> Iterator[tuple[LinedMap, Scope]]:
    """Every step mapping, paired with the loop names visible to it, each with its type.

    A `for_each` construct is yielded with the names *around* it; its own steps get those
    plus its `as` (`item`) and its `bind` names (`text`).
    """
    yield from _iter_scoped(root, {})


def _iter_scoped(parent: LinedMap, scope: Scope) -> Iterator[tuple[LinedMap, Scope]]:
    for node in child_steps(parent):
        yield node, scope
        if is_for_each(node):
            inner = dict(scope)
            declared = node.get(AS_KEY)
            if isinstance(declared, str):
                inner[declared] = ITEM_TYPE
            for name in bind_names(node):
                inner[name] = TEXT_TYPE
            yield from _iter_scoped(node, inner)
