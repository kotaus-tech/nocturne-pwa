import { useState } from "react";
import type { Character } from "../../types";
import { getCharacterDisplayName } from "../../utils/characterName";
import { Modal } from "../common/Modal";

type Portrait = Pick<Character, "name" | "displayName" | "avatarUrl">;

function PortraitImage({ character }: { character: Portrait }) {
  const [failed, setFailed] = useState(false);

  return failed ? (
    <p role="status" className="py-10 text-center text-sm text-content-muted">
      Не удалось загрузить аватар.
    </p>
  ) : (
    <img
      src={character.avatarUrl}
      alt={`Аватар: ${getCharacterDisplayName(character)}`}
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
    <Modal open={character !== null} onClose={onClose} title={character ? getCharacterDisplayName(character) : undefined}>
      {character && <PortraitImage key={character.avatarUrl} character={character} />}
    </Modal>
  );
}
