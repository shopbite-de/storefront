/**
 * Where the login leads back to: the table a message was about (#748), whose
 * page needs it. Set by that page's layout and never read from an address, so
 * it is always a page of this shop. The login takes it once.
 */
export function useLoginReturn() {
  const path = useState<string | undefined>("login-return");
  return {
    returnTo: (own: string) => {
      path.value = own;
    },
    take: () => {
      const own = path.value;
      path.value = undefined;
      return own;
    },
  };
}
