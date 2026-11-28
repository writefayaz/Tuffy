/** The signed-in person on whose behalf a data-layer function runs. */
export interface Actor {
  userId: string;
  name: string;
  email: string;
  /** Set while an admin previews the app as another role. */
  viewAs?: { orgId: string; role: string };
}
