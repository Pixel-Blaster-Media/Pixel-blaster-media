// Supabase Edge entry point. The booking server holds the private signing key.
// This public key only verifies authorizations for individual upload parts.
import { relayPart } from "./relay.ts";

const verificationKey = "b98NiVTAwtD6ulFP3FmA9JZxGUl310Q9Vmr6o_OWt1Y";
declare const Deno: { serve: (handle: (request: Request) => Promise<Response>) => void };
Deno.serve((request) => relayPart(request, verificationKey));
