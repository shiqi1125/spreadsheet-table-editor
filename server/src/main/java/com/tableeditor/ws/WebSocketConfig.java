package com.tableeditor.ws;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

import com.tableeditor.SheetsProperties;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final SheetWebSocketHandler handler;
    private final SheetsProperties props;

    public WebSocketConfig(SheetWebSocketHandler handler, SheetsProperties props) {
        this.handler = handler;
        this.props = props;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(handler, "/ws/sheets/*")
                .setAllowedOrigins(props.allowedOrigins().toArray(String[]::new));
    }
}
