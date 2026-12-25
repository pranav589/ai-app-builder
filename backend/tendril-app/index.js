import { registerRootComponent } from "expo"

// Never shown: the launcher's home screen (patches/) comes first, and every project brings its own code.
registerRootComponent(() => null)
