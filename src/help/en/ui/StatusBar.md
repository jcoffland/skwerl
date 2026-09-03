What just happened, and where you are.

## part.message

The last thing the app has to say: what was saved, what was loaded, why
something did not happen.  Nothing here is a dialog, so a message is the only
notice you get.

## part.errors

Media the project asks for that is not on this machine.  Click it for the list
and a way to point each component somewhere the file exists.

This one stays while the condition does -- a message would be gone in three
seconds, and a patch quietly playing defaults instead of its samples is worth
more than that.

## part.breadcrumb

How deep into the patch you are.  Each level is a compound you opened; click one
to come back out to it, or press **Escape** to leave the innermost.

**Library** in front of the trail means what is open is a library component
rather than part of the project -- editing it reaches every project that
references it.
