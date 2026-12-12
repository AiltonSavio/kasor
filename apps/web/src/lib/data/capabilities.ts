import { queryOptions } from "@tanstack/react-query";
import { fetchCapabilities } from "../capabilities";
import { SHOWN_FOR } from "./client";

export const capabilitiesRead = () =>
  queryOptions({
    queryKey: ["attestor-capabilities"],
    queryFn: () => fetchCapabilities(),
    staleTime: SHOWN_FOR.yours,
    refetchInterval: SHOWN_FOR.yoursInBackground,
  });
