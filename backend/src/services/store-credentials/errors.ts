/** A store key that was refused, with a message meant for the creator. */
export class StoreCredentialError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}
