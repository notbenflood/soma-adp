# Connection intents

Generic service discovery and agent initiated setup requests have been removed from this installation. Agents should use only approved tools already assigned through saved service connections. For unavailable service access or account setup, the service owner must use the approved owner workflow outside the agent runtime. Former generic runtime discovery/request interfaces are unavailable.

AI provider authentication remains supported through the managed AI connection settings and sign-in/repair flow. The shared `connection_intent` interaction is retained only where required by AI authentication; it is not a generic service discovery or access request mechanism. Existing saved service gateways, their grants, and assigned tools continue to be managed through their owner-controlled settings.
