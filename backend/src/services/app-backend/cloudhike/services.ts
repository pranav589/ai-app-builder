import { composeServices } from "../compose-services"
import { authApi } from "./auth"
import { uploadFile } from "./storage"

export const appServices = composeServices({ authApi, uploadFile })
export { readFile } from "./storage"
