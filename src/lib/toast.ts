// Toasts. sonner's Toaster keeps the toasts it is given in its own state, so it must be listening
// before one is raised. It used to be mounted on every page, which loaded sonner's code (10KB
// compressed) with every page for the few visits that ever see a toast; now the first toast
// mounts it (see LazyToaster) and is raised once it listens.
let mountToaster: (() => Promise<void>) | null = null;

export function setToasterMount(mount: () => Promise<void>) {
  mountToaster = mount;
}

async function show(kind: "success" | "error", message: string) {
  const [{ toast: sonner }] = await Promise.all([import("sonner"), mountToaster?.()]);
  sonner[kind](message);
}

export const toast = {
  success: (message: string) => void show("success", message),
  error: (message: string) => void show("error", message),
};
