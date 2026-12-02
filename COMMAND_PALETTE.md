# Using K-Menu

Press **⌘K** on macOS or **Ctrl+K** on Linux and Windows, anywhere in Freelens.
The shortcut can be changed in Preferences → Extensions → K-Menu; there, "Cmd"
means the Command key on macOS and Ctrl elsewhere.

## Searching a cluster

In a cluster, type to search every resource it has, the custom resources of
its CRDs included (events are left out). Every word must match; a name match
ranks above a kind or namespace match, so `redis` lists the redis pods before
everything else in the `redis` namespace. A word can be a kind or its kubectl
short name: `po argocd`, `deploy api`, `svc web`. The part of the name that
matched is highlighted.

With nothing typed, the resources you opened last come first.

### Filters

| Type                 | Narrows to                                      |
| -------------------- | ----------------------------------------------- |
| `kind:`              | one kind (`kind:deploy` finds Deployment)       |
| `pod:`, `deploy:`, … | any kind of the cluster (`certificate:`)        |
| `namespace:` / `ns:` | one namespace                                   |
| `node:`              | the pods running on a node, and the node itself |

A kind prefix (name, plural or kubectl short name) becomes a `kind:` chip as
soon as the colon is typed, and what follows it is searched: `deploy:argo`.
After `kind:`, `namespace:` or `node:` the list shows the values with how many
resources each matches. Enter or Tab adds the selected one as a chip; Backspace in an empty
field removes the last chip. Several filters of one type are alternatives
(`kind:Pod` or `kind:Service`); filters of different types all apply.

## Acting on a resource

| Key                           | Does                              |
| ----------------------------- | --------------------------------- |
| ↑ ↓, Ctrl+N / Ctrl+P, PgUp/Dn | Move the selection                |
| Enter                         | Open the resource's details       |
| Tab, →, or ⌘/Ctrl+Enter       | Actions for the resource          |
| Esc                           | Clear the text, go back, or close |

The actions are: open details, show logs (pods), copy the name, copy a
`kubectl get … -o yaml` command, and delete. Deleting asks first, in the
palette: Enter cancels, ↓ then Enter deletes.

The footer always shows what Enter, Tab and Esc do at that moment.

## Commands

Type `/` for the commands:

| Command         | Does                                       |
| --------------- | ------------------------------------------ |
| `/cluster name` | Switch to another cluster                  |
| `/logs name`    | Pick a pod and open its logs               |
| `/delete name`  | Pick a resource and delete it (asks first) |
| `/refresh`      | Load the resources again                   |

`/logs ` and `/delete ` list their resources as soon as the space is typed,
and take the same filters. A cluster can also be found by typing part of its
name after `/`, or straight away outside a cluster, where the palette only
switches clusters. The cluster you are in is marked as current and listed last;
clusters of the same name show which kubeconfig file they come from.

## How it works

The palette lives in Freelens' root window (`src/renderer/components/k-menu-palette.ts`),
but a cluster's resources only exist in that cluster's frame. The palette asks
the frame for them, and to open, delete or show logs, by `postMessage`
(`src/renderer/frame-request.ts`, answered in `src/renderer/index.tsx`). The
list is cached per cluster: reopening shows it at once and refreshes it in the
background, keeping the selection.

Searching, ranking and filters are pure functions in `src/renderer/search.ts`,
with tests next to them.
