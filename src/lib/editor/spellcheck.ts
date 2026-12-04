import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type NSpell from "nspell";

interface SpellcheckOptions {
  isEnabled: () => boolean;
  customWords: () => string[];
  addWord: (word: string) => void;
}

interface Misspelling {
  from: number;
  to: number;
  word: string;
}

export const spellcheckKey = new PluginKey<DecorationSet>("spellcheck");

const segmenter = new Intl.Segmenter("en-US", { granularity: "word" });
const latinWord = /^[\p{Script=Latin}\p{M}]+(?:['’][\p{Script=Latin}\p{M}]+)*$/u;

export function createSpellcheck(options: SpellcheckOptions) {
  return Extension.create({
    name: "spellcheck",

    addProseMirrorPlugins() {
      let checker: NSpell | undefined;
      let acceptedWords = new Set(options.customWords());
      let blockCache = new WeakMap<ProseMirrorNode, Misspelling[]>();

      function checkBlock(block: ProseMirrorNode, dictionary: NSpell) {
        const cached = blockCache.get(block);
        if (cached) return cached;

        const excluded: { from: number; to: number }[] = [];
        block.forEach((child, offset) => {
          if (child.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link")) {
            excluded.push({ from: offset, to: offset + child.nodeSize });
          }
        });

        const misspellings: Misspelling[] = [];
        const text = block.textBetween(0, block.content.size, "\n", "\n");
        for (const { segment, index, isWordLike } of segmenter.segment(text)) {
          if (!isWordLike || segment.length > 64 || !latinWord.test(segment)) continue;
          const word = segment.normalize("NFC").replace(/’/g, "'");
          const end = index + segment.length;

          if (
            !acceptedWords.has(word.toLowerCase()) &&
            !excluded.some(({ from, to }) => from < end && to > index) &&
            !dictionary.correct(word)
          ) {
            misspellings.push({ from: index, to: end, word });
          }
        }
        blockCache.set(block, misspellings);
        return misspellings;
      }

      function decorate(doc: ProseMirrorNode) {
        const dictionary = checker;
        if (!dictionary || !options.isEnabled()) return DecorationSet.empty;

        const decorations: Decoration[] = [];
        doc.descendants((node, pos) => {
          if (!node.isTextblock) return true;
          if (!node.type.spec.code) {
            for (const { from, to, word } of checkBlock(node, dictionary)) {
              decorations.push(
                Decoration.inline(
                  pos + 1 + from,
                  pos + 1 + to,
                  { class: "misspelled-word" },
                  { word }
                )
              );
            }
          }
          return false;
        });
        return DecorationSet.create(doc, decorations);
      }

      return [
        new Plugin({
          key: spellcheckKey,
          state: {
            init: () => DecorationSet.empty,
            apply(transaction, previous) {
              if (transaction.getMeta(spellcheckKey)) {
                acceptedWords = new Set(options.customWords());
                blockCache = new WeakMap();
              } else if (!transaction.docChanged) {
                return previous;
              }
              return decorate(transaction.doc);
            }
          },
          view(view) {
            void Promise.all([
              import("nspell"),
              import("../../../build/resources/dictionaries/en_US.aff?raw"),
              import("../../../build/resources/dictionaries/en_US.dic?raw")
            ])
              .then(([{ default: nspell }, aff, dic]) => {
                if (view.isDestroyed) return;
                checker = nspell(aff.default, dic.default);
                view.dispatch(view.state.tr.setMeta(spellcheckKey, true));
              })
              .catch((error) => console.error("Could not load the spelling dictionary:", error));
            return {};
          },
          props: {
            decorations: (state) => spellcheckKey.getState(state),
            handleDOMEvents: {
              contextmenu(view, event) {
                const ipc = window.ipcRenderer;
                const target = event.target;
                if (!checker || !ipc || !(target instanceof Element)) return false;
                if (!target.closest(".misspelled-word")) return false;

                const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
                if (!coords) return false;
                const misspelling = spellcheckKey
                  .getState(view.state)
                  ?.find(coords.pos, coords.pos)[0];
                if (!misspelling) return false;

                event.preventDefault();
                const doc = view.state.doc;
                const { from, to, spec } = misspelling;
                const suggestions = checker.suggest(spec.word).slice(0, 5);
                void ipc
                  .showSpellingMenu(suggestions)
                  .then((choice) => {
                    if (view.isDestroyed || choice === null) return;
                    if (choice === "add") {
                      options.addWord(spec.word);
                    } else if (view.state.doc === doc && suggestions[choice]) {
                      view.dispatch(view.state.tr.insertText(suggestions[choice], from, to));
                    }
                    view.focus();
                  })
                  .catch((error) => console.error("Could not open the spelling menu:", error));
                return true;
              }
            }
          }
        })
      ];
    }
  });
}
