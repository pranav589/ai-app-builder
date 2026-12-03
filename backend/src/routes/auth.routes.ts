import { Router } from "express"
import { requireTrustedOriginJson } from "../middleware/origin"
import { getSession, oauthSignIn, oauthStart, signIn, signOut, signUp } from "../controllers/auth.controller"

export const authRouter = Router()

authRouter.get("/session", getSession)
authRouter.get("/google", oauthStart("google"))
authRouter.get("/github", oauthStart("github"))
authRouter.post("/oauth", requireTrustedOriginJson, oauthSignIn)
authRouter.post("/sign-in", requireTrustedOriginJson, signIn)
authRouter.post("/sign-up", requireTrustedOriginJson, signUp)
authRouter.post("/sign-out", requireTrustedOriginJson, signOut)
