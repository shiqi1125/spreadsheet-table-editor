package com.tableeditor.api;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.tableeditor.collab.CollabService;
import com.tableeditor.collab.LogEntry;
import com.tableeditor.model.Op;
import com.tableeditor.model.SheetState;
import com.tableeditor.persistence.SheetSummary;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;

@RestController
@RequestMapping("/api/sheets")
@Validated
public class SheetController {

    public record NameRequest(@NotBlank @Size(max = 200) String name) {
    }

    public record ImportRequest(@NotEmpty @Size(max = 10_000) List<Op> ops) {
    }

    public record ImportResult(long version, int applied) {
    }

    private final CollabService collab;

    public SheetController(CollabService collab) {
        this.collab = collab;
    }

    @GetMapping
    public List<SheetSummary> list() {
        return collab.list();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public SheetSummary create(@Valid @RequestBody NameRequest req) {
        return collab.create(req.name().strip());
    }

    /** Current state of the sheet; the client loads this, then opens the WebSocket. */
    @GetMapping("/{id}")
    public SheetState get(@PathVariable String id) {
        return collab.snapshot(id);
    }

    @PatchMapping("/{id}")
    public SheetSummary rename(@PathVariable String id, @Valid @RequestBody NameRequest req) {
        return collab.rename(id, req.name().strip());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id) {
        collab.delete(id);
    }

    /** Ops applied after {@code since}, oldest first (history and debugging). */
    @GetMapping("/{id}/ops")
    public List<LogEntry> ops(@PathVariable String id, @RequestParam(defaultValue = "0") @Min(0) long since) {
        return collab.opsSince(id, since);
    }

    /** Apply a batch of ops, e.g. from an import; connected editors receive them live. */
    @PostMapping("/{id}/ops")
    public ImportResult importOps(@PathVariable String id, @Valid @RequestBody ImportRequest req) {
        long version = collab.importOps(id, req.ops());
        return new ImportResult(version, req.ops().size());
    }
}
