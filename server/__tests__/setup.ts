import { useDefaultUser } from "../store.ts";

// Code that runs outside a signed-in request (most unit tests) works on this runner's data.
// Tests about accounts turn it off with useDefaultUser(null).
useDefaultUser("default");
