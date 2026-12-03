import type { Api } from "../../api.d.ts";
import {
  decryptBytes,
  decryptedName,
  encryptBytes,
  encryptedName,
  generateIdentity,
  looksLikeText,
} from "./age-crypto.ts";
import {
  clearIdentity,
  hasIdentity,
  type PasskeySource,
  saveIdentity,
  storedRecipient,
  unlockSecret,
  webauthnSupported,
} from "./age-store.ts";

type Mode = "encrypt" | "decrypt" | "reencrypt";

const shorten = (key: string) => (key.length > 16 ? `${key.slice(0, 12)}…${key.slice(-4)}` : key);
const parseRecipients = (text: string): string[] =>
  text
    .split(/\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.startsWith("age1"));

export default function init(api: Api) {
  let mode: Mode = "encrypt";
  let input: File | null = null;
  let result: File | null = null;
  let recipientText = ""; // ephemeral recipient(s) for encrypt
  let identityText = ""; // ephemeral identity for decrypt
  let armor = false;
  let addSelf = false; // also encrypt to your own key (extra recipient)

  const draw = () => {
    api.requestUpdate();
  };
  const toast = (m: string) => api.toast.show(m, { duration: 3000 });

  const confirmReplace = async (): Promise<boolean> => {
    if (!hasIdentity()) {
      return true;
    }
    const choice = await api.dialog.pick([{ label: "Replace identity" }, { label: "Cancel" }], {
      title: "Replace your identity? The current secret is lost unless you've backed it up.",
    });
    return choice?.label === "Replace identity";
  };

  // When no identity is wrapped yet, let the user mint a fresh passkey or reuse
  // one they already have (avoids piling up duplicate age passkeys). Re-wrapping
  // an existing identity always reuses its own passkey, so we skip the prompt.
  const choosePasskeySource = async (): Promise<PasskeySource | null> => {
    if (hasIdentity() || !webauthnSupported()) {
      return "new";
    }
    const choice = await api.dialog.pick(
      [{ label: "Create a new passkey" }, { label: "Use an existing passkey" }],
      { title: "Wrap your identity to a passkey" },
    );
    if (!choice) {
      return null;
    }
    return choice.label.startsWith("Use") ? "existing" : "new";
  };

  const persist = async (secret: string, how: string, source: PasskeySource) => {
    try {
      const stored = await api.withProgress({ title: "Saving identity" }, async (p) => {
        p.report({ message: "Wrapping secret to your passkey…" });
        // Await into a temp so the callback keeps an `await` (require-await)
        // without tripping `return-await`.
        const saved = await saveIdentity(secret, source);
        return saved;
      });
      toast(`${how}: ${shorten(stored.recipient)}`);
      draw();
    } catch (error) {
      toast(`Could not save identity: ${(error as Error).message}`);
    }
  };

  const generate = async () => {
    if (!(await confirmReplace())) {
      return;
    }
    const source = await choosePasskeySource();
    if (!source) {
      return;
    }
    await persist(await generateIdentity(), "New identity", source);
  };

  const importIdentity = async () => {
    const entered = await api.dialog.input({
      title: "Import identity",
      placeholder: "AGE-SECRET-KEY-1…",
    });
    const secret = entered?.trim();
    if (secret === undefined || secret === "") {
      return;
    }
    if (!secret.startsWith("AGE-SECRET-KEY-1")) {
      toast("That doesn't look like an AGE-SECRET-KEY-1… identity");
      return;
    }
    if (!(await confirmReplace())) {
      return;
    }
    const source = await choosePasskeySource();
    if (!source) {
      return;
    }
    await persist(secret, "Imported identity", source);
  };

  const copyPublic = async () => {
    const r = storedRecipient();
    if (r === null || r === "") {
      toast("No identity yet — generate or import one");
      return;
    }
    await navigator.clipboard.writeText(r);
    toast("Public key copied");
  };

  const copySecret = async () => {
    if (!hasIdentity()) {
      toast("No identity yet — generate or import one");
      return;
    }
    try {
      const secret = await unlockSecret();
      await navigator.clipboard.writeText(secret);
      api.toast.show("Secret key copied — handle with care", { duration: 5000 });
    } catch (error) {
      toast(`Could not unlock: ${(error as Error).message}`);
    }
  };

  const forget = async () => {
    if (!hasIdentity()) {
      return;
    }
    if (!(await confirmReplace())) {
      return;
    }
    clearIdentity();
    toast("Identity forgotten");
    draw();
  };

  const doEncrypt = async () => {
    if (!input) {
      toast("Choose a file to encrypt");
      return;
    }
    const typed = parseRecipients(recipientText);
    const own = storedRecipient();
    let base: string[];
    if (typed.length > 0) {
      base = typed;
    } else if (own !== null && own !== "") {
      base = [own];
    } else {
      base = [];
    }
    // When "also add my own key" is checked, include it as an extra recipient
    // so you can decrypt the file too. Dedupe in case it's already in the list.
    const recipients = addSelf && own !== null && own !== "" ? [...new Set([...base, own])] : base;
    if (recipients.length === 0) {
      toast("Add a recipient (age1…) or generate an identity first");
      return;
    }
    const f = input;
    try {
      await api.withProgress({ title: "Encrypting" }, async (p) => {
        p.report({ message: "Encrypting…" });
        const data = new Uint8Array(await f.arrayBuffer());
        const out = await encryptBytes(recipients, data, { armor });
        result = new File([out as BlobPart], encryptedName(f.name), {
          type: armor ? "text/plain" : "application/age",
        });
        draw();
      });
    } catch (error) {
      toast(`Encryption failed: ${(error as Error).message}`);
    }
  };

  const doDecrypt = async () => {
    if (!input) {
      toast("Choose an .age file to decrypt");
      return;
    }
    // Resolve identities up front, inside the click's user activation — the
    // passkey unlock needs the gesture.
    let identities: string[];
    const typed = identityText.trim();
    if (typed !== "") {
      identities = [typed];
    } else if (hasIdentity()) {
      try {
        identities = [await unlockSecret()];
      } catch (error) {
        toast(`Could not unlock: ${(error as Error).message}`);
        return;
      }
    } else {
      toast("Paste an AGE-SECRET-KEY-1… or set up an identity first");
      return;
    }
    const f = input;
    try {
      await api.withProgress({ title: "Decrypting" }, async (p) => {
        p.report({ message: "Decrypting…" });
        const data = new Uint8Array(await f.arrayBuffer());
        const out = await decryptBytes(identities, data);
        // Plain text gets a type, so the output menu can copy it. Other bytes stay untyped.
        result = new File([out as BlobPart], decryptedName(f.name), {
          type: out.length > 0 && looksLikeText(out) ? "text/plain" : "",
        });
        draw();
      });
    } catch (error) {
      toast(`Decryption failed — wrong key or not an age file (${(error as Error).message})`);
    }
  };

  // Re-encrypt: decrypt a file that's addressed to you, then encrypt the
  // plaintext to new recipient(s). You're always kept as a recipient, so the
  // result stays decryptable by you (the "add my own key" box is forced on).
  const doReencrypt = async () => {
    if (!input) {
      toast("Choose an .age file to re-encrypt");
      return;
    }
    const own = storedRecipient();
    if (own === null || own === "") {
      toast("Set up an identity first — re-encryption needs your key");
      return;
    }
    const typed = parseRecipients(recipientText);
    const recipients = [...new Set([...typed, own])];
    // Unlock inside the click's user activation — the passkey needs the gesture.
    let identity: string;
    try {
      identity = await unlockSecret();
    } catch (error) {
      toast(`Could not unlock: ${(error as Error).message}`);
      return;
    }
    const f = input;
    try {
      await api.withProgress({ title: "Re-encrypting" }, async (p) => {
        p.report({ message: "Decrypting…" });
        const data = new Uint8Array(await f.arrayBuffer());
        const plain = await decryptBytes([identity], data);
        p.report({ message: "Encrypting…" });
        const out = await encryptBytes(recipients, plain, { armor });
        const name = f.name.endsWith(".age") ? f.name : encryptedName(f.name);
        result = new File([out as BlobPart], name, {
          type: armor ? "text/plain" : "application/age",
        });
        draw();
      });
    } catch (error) {
      toast(`Re-encryption failed — wrong key or not an age file (${(error as Error).message})`);
    }
  };

  api.onRender = () => {
    api.ui.window.setTitle("age");
    api.ui.window.setWidth(420);

    api.ui.menu("Identity", () => {
      api.ui.menuItem("Generate random identity…", { onClick: () => void generate() });
      api.ui.menuItem("Import identity…", { onClick: () => void importIdentity() });
      api.ui.menuSeparator();
      api.ui.menuItem("Copy public key", { onClick: () => void copyPublic() });
      api.ui.menuItem("Copy secret key", { onClick: () => void copySecret() });
      api.ui.menuSeparator();
      api.ui.menuItem("Forget identity", { onClick: () => void forget() });
    });

    api.ui.segmented(mode, {
      options: [
        { value: "encrypt", label: "Encrypt" },
        { value: "decrypt", label: "Decrypt" },
        { value: "reencrypt", label: "Re-encrypt" },
      ],
      onChange: (v) => {
        mode = v as Mode;
        result = null;
        draw();
      },
    });

    const own = storedRecipient();
    if (own !== null && own !== "") {
      api.ui.label("Your public key:");
      api.ui.copyableText(own);
    } else {
      api.ui.label(
        webauthnSupported()
          ? "No identity yet — use the Identity menu, or paste keys below."
          : "No passkey support here — use ephemeral keys below.",
      );
    }

    let fileLabel: string;
    if (mode === "encrypt") {
      fileLabel = "Choose, drop, or paste a file to encrypt";
    } else if (mode === "decrypt") {
      fileLabel = "Choose, drop, or paste an .age file to decrypt";
    } else {
      fileLabel = "Choose, drop, or paste an .age file to re-encrypt";
    }
    api.ui.file(input, {
      label: fileLabel,
      onFile: (f) => {
        input = f;
        result = null;
        draw();
      },
      onClear: () => {
        input = null;
        result = null;
        draw();
      },
    });

    if (mode === "encrypt") {
      api.ui.textInput(recipientText, {
        placeholder:
          own !== null && own !== "" ? "Recipient age1… (blank = your own key)" : "Recipient age1…",
        onChange: (v) => {
          recipientText = v;
        },
      });
      api.ui.checkbox("Also add my own key as a recipient", {
        checked: addSelf,
        disabled: own === null || own === "",
        onChange: (v) => {
          addSelf = v;
          draw();
        },
      });
      api.ui.checkbox("ASCII armor (text output)", {
        checked: armor,
        onChange: (v) => {
          armor = v;
          draw();
        },
      });
      api.ui.button("Encrypt", { onClick: () => void doEncrypt() });
    } else if (mode === "decrypt") {
      if (!hasIdentity()) {
        api.ui.textInput(identityText, {
          placeholder: "Identity AGE-SECRET-KEY-1…",
          onChange: (v) => {
            identityText = v;
          },
        });
      }
      api.ui.button(hasIdentity() ? "Decrypt (unlock with passkey)" : "Decrypt", {
        onClick: () => void doDecrypt(),
      });
    } else {
      api.ui.textInput(recipientText, {
        placeholder: "Add recipient age1…",
        onChange: (v) => {
          recipientText = v;
        },
      });
      // Re-encryption always keeps you as a recipient — forced on, can't toggle.
      api.ui.checkbox("Also add my own key as a recipient", { checked: true, disabled: true });
      api.ui.checkbox("ASCII armor (text output)", {
        checked: armor,
        onChange: (v) => {
          armor = v;
          draw();
        },
      });
      api.ui.button(hasIdentity() ? "Re-encrypt (unlock with passkey)" : "Re-encrypt", {
        onClick: () => void doReencrypt(),
      });
    }

    let outputLabel: string;
    let outputPlaceholder: string;
    if (mode === "encrypt") {
      outputLabel = "Encrypted output:";
      outputPlaceholder = "Encrypted file appears here";
    } else if (mode === "decrypt") {
      outputLabel = "Decrypted output:";
      outputPlaceholder = "Decrypted file appears here";
    } else {
      outputLabel = "Re-encrypted output:";
      outputPlaceholder = "Re-encrypted file appears here";
    }
    api.ui.label(outputLabel);
    api.ui.file(result, {
      readOnly: true,
      label: outputPlaceholder,
    });
  };
}
