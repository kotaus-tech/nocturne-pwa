import { useState } from "react";
import type { Character } from "../../types";
import { Modal } from "../common/Modal";

type Portrait = Pick<Character, "name" | "avatarUrl">;

function PortraitImage({ name, avatarUrl }: Portrait) {
  const [failed, setFailed] = useState(false);

  return failed ? (
    <p role="status" className="py-10 text-center text-sm text-content-muted">
      Не удалось загрузить аватар.
    </p>
  ) : (
    <img
      src={avatarUrl}
      alt={`Аватар: ${name}`}
      draggable={false}
      onError={() => setFailed(true)}
      className="block h-auto max-h-[70dvh] w-full rounded-2xl object-contain"
    />
  );
}

export function AvatarPreview({ character, onClose }: {
  character: Portrait | null;
  onClose: () => void;
}) {
  return (
    <Modal open={character !== null} onClose={onClose} title={character?.name}>
      {character && <PortraitImage key={character.avatarUrl} {...character} />}
    </Modal>
  );
}
