import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import { newTlProfileId } from "@/lib/tl-format";

// A TL profile adds a prefix and suffix to each line, and can set its text and outline colors.
export const blankTlProfile = (Name: string, id = newTlProfileId()) => ({
  id,
  Name,
  Prefix: "",
  Suffix: "",
  useCC: false,
  CC: "#000000",
  useOC: false,
  OC: "#000000",
});

export const defaultTlProfiles = [blankTlProfile("Default", "default")];

// Switching between the TL client's and script editor's profiles. Every switch shows the profile
// legend for a few seconds. Profile 0 is the default one: it can't be removed or moved, and Tab
// cycles through the custom profiles only.
export function useTlProfileSwitcher(profile: any[], setProfile: Dispatch<SetStateAction<any[]>>) {
  const [profileIdx, setProfileIdx] = useState(0);
  const [profileDisplay, setProfileDisplay] = useState(false);
  const profileDisplayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (profileDisplayTimer.current) clearTimeout(profileDisplayTimer.current);
    },
    [],
  );

  function showProfileList() {
    setProfileDisplay(true);
    if (profileDisplayTimer.current) clearTimeout(profileDisplayTimer.current);
    profileDisplayTimer.current = setTimeout(() => setProfileDisplay(false), 3000);
  }
  function jump(idx: number) {
    if (idx < profile.length) setProfileIdx(idx);
    showProfileList();
  }
  function down(isTab = false) {
    setProfileIdx((idx) => (idx === profile.length - 1 ? (isTab ? 1 : 0) : idx + 1));
    showProfileList();
  }
  function up() {
    setProfileIdx((idx) => (idx === 0 ? profile.length - 1 : idx - 1));
    showProfileList();
  }
  // Moves the active profile one place.
  function swap(dir: -1 | 1) {
    if (
      (dir === -1 && profileIdx <= 1) ||
      (dir === 1 && (profileIdx === 0 || profileIdx >= profile.length - 1))
    ) {
      showProfileList();
      return;
    }
    setProfile((prev) => {
      const next = [...prev];
      [next[profileIdx + dir], next[profileIdx]] = [next[profileIdx], next[profileIdx + dir]];
      return next;
    });
    setProfileIdx((idx) => idx + dir);
    showProfileList();
  }
  function add(rawName: string) {
    setProfile((prev) => [...prev, blankTlProfile(rawName.trim() || `Profile ${profile.length}`)]);
    setProfileIdx(profile.length);
    showProfileList();
  }
  // Removes the active profile; `onRemoved` gets its index first.
  function remove(onRemoved?: (index: number) => void) {
    if (profileIdx !== 0) {
      const removedIdx = profileIdx;
      onRemoved?.(removedIdx);
      setProfile((prev) => prev.filter((_, idx) => idx !== removedIdx));
      setProfileIdx((idx) => Math.max(0, idx - 1));
    }
    showProfileList();
  }

  return {
    profileIdx,
    setProfileIdx,
    profileDisplay,
    showProfileList,
    jump,
    down,
    up,
    swap,
    add,
    remove,
  };
}
